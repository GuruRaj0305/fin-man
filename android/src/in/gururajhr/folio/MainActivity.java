package in.gururajhr.folio;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Bundle;
import android.provider.Settings;
import android.webkit.CookieManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import java.lang.ref.WeakReference;
import java.util.ArrayList;
import java.util.List;
import java.util.TreeMap;
import org.json.JSONArray;
import org.json.JSONObject;

public final class MainActivity extends Activity {
  private static WeakReference<MainActivity> instance = new WeakReference<>(null);
  private static final Uri SITE = Uri.parse(Vault.ORIGIN);
  private WebView view;
  private WebMessagePort port;
  private String owner = "";
  private ValueCallback<Uri[]> fileResult;

  private static boolean trusted(Uri uri) {
    return "https".equals(uri.getScheme()) && SITE.getAuthority().equals(uri.getAuthority());
  }

  @Override
  public void onCreate(Bundle state) {
    super.onCreate(state);
    instance = new WeakReference<>(this);
    view = new WebView(this);
    setContentView(view);
    view.setOnApplyWindowInsetsListener(
        (v, insets) -> {
          v.setPadding(
              insets.getSystemWindowInsetLeft(),
              insets.getSystemWindowInsetTop(),
              insets.getSystemWindowInsetRight(),
              insets.getSystemWindowInsetBottom());
          return insets.consumeSystemWindowInsets();
        });
    WebSettings settings = view.getSettings();
    settings.setJavaScriptEnabled(true);
    settings.setDomStorageEnabled(true);
    settings.setAllowFileAccess(false);
    settings.setAllowContentAccess(false);
    settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
    settings.setUserAgentString(settings.getUserAgentString() + " FolioSmartAndroid/1");
    CookieManager.getInstance().setAcceptThirdPartyCookies(view, false);
    view.setWebViewClient(
        new WebViewClient() {
          @Override
          public boolean shouldOverrideUrlLoading(WebView web, WebResourceRequest request) {
            return !trusted(request.getUrl());
          }

          @Override
          public void onPageStarted(WebView web, String url, android.graphics.Bitmap icon) {
            closePort();
          }

          @Override
          public void onPageFinished(WebView web, String url) {
            if (!trusted(Uri.parse(url)) || isFinishing()) return;
            closePort();
            WebMessagePort[] channel = web.createWebMessageChannel();
            port = channel[0];
            port.setWebMessageCallback(
                new WebMessagePort.WebMessageCallback() {
                  @Override
                  public void onMessage(WebMessagePort sender, WebMessage msg) {
                    if (channel[0] != port) return;
                    try {
                      handle(new JSONObject(msg.getData()));
                    } catch (Exception e) {
                      storageError();
                    }
                  }
                });
            web.postWebMessage(
                new WebMessage("folio-android-v1", new WebMessagePort[] {channel[1]}), SITE);
          }

          @Override
          public void onReceivedError(
              WebView web, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame() && !isFinishing())
              new AlertDialog.Builder(MainActivity.this)
                  .setTitle("Cannot reach Folio Smart")
                  .setMessage("Check your connection and try again.")
                  .setPositiveButton("Retry", (dialog, which) -> web.loadUrl(Vault.ORIGIN + "/"))
                  .setNegativeButton("Close", (dialog, which) -> finish())
                  .show();
          }
        });
    view.setWebChromeClient(
        new WebChromeClient() {
          @Override
          public boolean onShowFileChooser(
              WebView web, ValueCallback<Uri[]> result, FileChooserParams params) {
            if (fileResult != null) fileResult.onReceiveValue(null);
            fileResult = result;
            Intent intent =
                new Intent(Intent.ACTION_OPEN_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("*/*")
                    .putExtra(
                        Intent.EXTRA_MIME_TYPES,
                        new String[] {
                          "image/png",
                          "image/jpeg",
                          "image/webp",
                          "text/csv",
                          "text/comma-separated-values",
                          "application/vnd.ms-excel"
                        });
            try {
              startActivityForResult(intent, 41);
            } catch (android.content.ActivityNotFoundException e) {
              result.onReceiveValue(null);
              fileResult = null;
            }
            return true;
          }
        });
    view.loadUrl(Vault.ORIGIN + "/");
  }

  @Override
  protected void onActivityResult(int code, int result, Intent data) {
    super.onActivityResult(code, result, data);
    if (code != 41 || fileResult == null) return;
    Uri uri = result == RESULT_OK && data != null ? data.getData() : null;
    fileResult.onReceiveValue(
        uri != null && "content".equals(uri.getScheme()) ? new Uri[] {uri} : null);
    fileResult = null;
  }

  private void closePort() {
    if (port != null) port.close();
    port = null;
    owner = "";
  }

  private void handle(JSONObject msg) throws Exception {
    String action = msg.getString("action");
    if ("select".equals(action) && !owner.isEmpty() && owner.equals(msg.optString("owner"))) {
      selectApps();
      return;
    }
    synchronized (Vault.class) {
      Vault vault = new Vault(this);
      if ("bind".equals(action)) {
        String next = msg.getString("owner");
        JSONArray id = new JSONArray(next);
        if (id.length() != 3 || id.getLong(0) <= 0 || !"INR".equals(id.getString(2))) return;
        if (!vault.active().isEmpty() && !next.equals(vault.active())) {
          Vault.pause(vault.space(vault.active()));
          vault.activate("");
          vault.save();
        }
        owner = next;
        CookieManager.getInstance().flush();
      } else if ("logout".equals(action)) {
        if (!vault.active().isEmpty()) {
          Vault.pause(vault.space(vault.active()));
          vault.activate("");
          vault.save();
        }
        owner = "";
        return;
      } else {
        if (owner.isEmpty() || !owner.equals(msg.optString("owner"))) return;
        JSONObject space = vault.space(owner);
        if ("disable".equals(action)) {
          Vault.pause(space);
          vault.activate("");
        } else if ("ack".equals(action)) {
          JSONArray ids = msg.getJSONArray("ids");
          for (int i = 0; i < ids.length(); i++) {
            String id = ids.getString(i);
            JSONObject item = space.getJSONObject("queue").optJSONObject(id);
            if (item != null && !item.optBoolean("auto")) space.getJSONObject("queue").remove(id);
          }
        } else if ("forget".equals(action)) {
          space.getJSONObject("rules").remove(msg.getString("key"));
          Vault.pause(space);
        } else if ("learn".equals(action) && owner.equals(vault.active())) {
          JSONObject rule = msg.getJSONObject("rule");
          if (!rule.getString("mask").matches("[0-9]{4}")
              || rule.getString("merchant").isEmpty()
              || !space.getJSONObject("sources").has(rule.getString("source"))
              || rule.getLong("limit") <= 0) return;
          String key = Vault.keyFor(rule);
          space.getJSONObject("rules").put(key, rule.put("key", key));
        } else return;
        vault.save();
      }
    }
    report();
  }

  private void selectApps() throws Exception {
    PackageManager pm = getPackageManager();
    TreeMap<String, String> apps = new TreeMap<>();
    for (String pkg :
        new String[] {
          "com.google.android.apps.nbu.paisa.user",
          "com.phonepe.app",
          "net.one97.paytm",
          "in.org.npci.upiapp",
          "com.dreamplug.androidapp",
          "indwin.c3.shareapp",
          "com.csam.icici.bank.imobile",
          "com.snapwork.hdfc",
          "com.sbi.lotusintouch",
          "com.axis.mobile",
          "com.msf.kbank.mobile"
        }) {
      try {
        apps.put(pkg, pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString());
      } catch (PackageManager.NameNotFoundException ignored) {
      }
    }
    Intent upi = new Intent(Intent.ACTION_VIEW, Uri.parse("upi://pay"));
    for (ResolveInfo info : pm.queryIntentActivities(upi, PackageManager.MATCH_DEFAULT_ONLY))
      apps.put(info.activityInfo.packageName, info.loadLabel(pm).toString());
    if (apps.isEmpty()) {
      Toast.makeText(this, "No supported bank or UPI apps found", Toast.LENGTH_LONG).show();
      return;
    }
    final String selectedOwner = owner;
    List<String> packages = new ArrayList<>(apps.keySet());
    boolean[] checked = new boolean[packages.size()];
    String[] labels = new String[packages.size()];
    synchronized (Vault.class) {
      JSONObject existing = new Vault(this).space(owner).getJSONObject("sources");
      for (int i = 0; i < packages.size(); i++) {
        String pkg = packages.get(i);
        checked[i] = existing.has(pkg);
        labels[i] = apps.get(pkg) + "\n" + pkg;
      }
    }
    new AlertDialog.Builder(this)
        .setTitle("Choose trusted payment apps")
        .setMultiChoiceItems(labels, checked, (dialog, index, value) -> checked[index] = value)
        .setNegativeButton("Cancel", null)
        .setPositiveButton(
            "Continue",
            (dialog, which) -> {
              if (!selectedOwner.equals(owner)) return;
              try {
                JSONObject sources = new JSONObject();
                for (int i = 0; i < checked.length; i++)
                  if (checked[i]) sources.put(packages.get(i), apps.get(packages.get(i)));
                synchronized (Vault.class) {
                  Vault vault = new Vault(this);
                  JSONObject space = vault.space(owner);
                  space.put("sources", sources);
                  Vault.pause(space);
                  vault.activate(sources.length() > 0 ? owner : "");
                  vault.save();
                }
                report();
                if (sources.length() > 0 && !Vault.permission(this))
                  startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS));
              } catch (Exception e) {
                storageError();
              }
            })
        .show();
  }

  private void report() {
    if (port == null || owner.isEmpty()) return;
    try {
      synchronized (Vault.class) {
        port.postMessage(new WebMessage(new Vault(this).status(owner).toString()));
      }
    } catch (Exception e) {
      storageError();
    }
  }

  static void refresh() {
    MainActivity a = instance.get();
    if (a != null) a.runOnUiThread(a::report);
  }

  static void storageError() {
    MainActivity a = instance.get();
    if (a != null)
      a.runOnUiThread(
          () ->
              Toast.makeText(
                      a, "Could not access payment drafts. Reopen Folio Smart.", Toast.LENGTH_LONG)
                  .show());
  }

  @Override
  protected void onResume() {
    super.onResume();
    report();
  }

  @Override
  protected void onPause() {
    CookieManager.getInstance().flush();
    super.onPause();
  }

  @Override
  public void onBackPressed() {
    if (view.canGoBack()) view.goBack();
    else super.onBackPressed();
  }

  @Override
  protected void onDestroy() {
    if (instance.get() == this) instance.clear();
    if (fileResult != null) fileResult.onReceiveValue(null);
    closePort();
    view.destroy();
    super.onDestroy();
  }
}
