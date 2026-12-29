package in.gururajhr.folio;

import android.app.NotificationManager;
import android.content.ComponentName;
import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Arrays;
import java.util.Iterator;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONArray;
import org.json.JSONObject;

/** Encrypted, device-only queue. All read/modify/write operations share one lock. */
final class Vault {
  static final String ORIGIN = "https://smfin.gururajhr.in";
  private static final String ALIAS = "folio.alerts.v1";
  private static final String PROVIDER = "AndroidKeyStore";
  private static SecretKey key;
  private final Context context;
  private final JSONObject root;

  private static SecretKey key() throws Exception {
    if (key != null) return key;
    KeyStore store = KeyStore.getInstance(PROVIDER);
    store.load(null);
    if (store.containsAlias(ALIAS)) key = (SecretKey) store.getKey(ALIAS, null);
    else {
      KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER);
      generator.init(
          new KeyGenParameterSpec.Builder(
                  ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
              .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
              .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
              .build());
      key = generator.generateKey();
    }
    return key;
  }

  Vault(Context context) throws Exception {
    this.context = context;
    String saved = context.getSharedPreferences("folio", 0).getString("data", null);
    if (saved == null) {
      root = new JSONObject();
      return;
    }
    byte[] bytes = Base64.decode(saved, Base64.NO_WRAP);
    Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
    cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, bytes, 0, 12));
    root =
        new JSONObject(
            new String(cipher.doFinal(bytes, 12, bytes.length - 12), StandardCharsets.UTF_8));
  }

  void save() throws Exception {
    Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
    cipher.init(Cipher.ENCRYPT_MODE, key());
    byte[] enc = cipher.doFinal(root.toString().getBytes(StandardCharsets.UTF_8));
    byte[] bytes = Arrays.copyOf(cipher.getIV(), enc.length + 12);
    System.arraycopy(enc, 0, bytes, 12, enc.length);
    if (!context
        .getSharedPreferences("folio", 0)
        .edit()
        .putString("data", Base64.encodeToString(bytes, Base64.NO_WRAP))
        .commit()) throw new IllegalStateException("Cannot save local payments");
  }

  static boolean permission(Context context) {
    return context
        .getSystemService(NotificationManager.class)
        .isNotificationListenerAccessGranted(new ComponentName(context, Payments.class));
  }

  String active() {
    return root.optString("active", "");
  }

  void activate(String owner) throws Exception {
    root.put("active", owner);
  }

  JSONObject space(String owner) throws Exception {
    if (!root.has(owner))
      root.put(
          owner,
          new JSONObject()
              .put("queue", new JSONObject())
              .put("rules", new JSONObject())
              .put("sources", new JSONObject())
              .put("seen", new JSONArray())
              .put("balances", new JSONObject())
              .put("recent", new JSONArray()));
    return root.getJSONObject(owner);
  }

  static String keyFor(JSONObject p) throws Exception {
    return PaymentAlert.matchKey(
        p.getString("source"),
        p.getString("direction"),
        p.getString("mask"),
        p.getString("merchant"));
  }

  static JSONObject rule(JSONObject space, JSONObject p) throws Exception {
    if (!space.getJSONObject("sources").has(p.getString("source"))) return null;
    JSONObject rule = space.getJSONObject("rules").optJSONObject(keyFor(p));
    if (rule == null
        || !PaymentAlert.withinRule(
            p.optBoolean("eligible"),
            p.getLong("amount"),
            rule.getLong("limit"),
            keyFor(rule),
            keyFor(p))) return null;
    return rule;
  }

  static void pause(JSONObject space) throws Exception {
    JSONObject queue = space.getJSONObject("queue");
    for (Iterator<String> i = queue.keys(); i.hasNext(); )
      queue.getJSONObject(i.next()).remove("auto");
  }

  static JSONArray values(JSONObject obj) throws Exception {
    JSONArray a = new JSONArray();
    for (Iterator<String> i = obj.keys(); i.hasNext(); ) a.put(obj.get(i.next()));
    return a;
  }

  JSONObject status(String owner) throws Exception {
    JSONObject space = space(owner);
    boolean allowed = permission(context);
    if (!allowed && owner.equals(active())) {
      pause(space);
      save();
    }
    JSONArray pending = new JSONArray();
    int scheduled = 0;
    JSONObject queue = space.getJSONObject("queue");
    for (Iterator<String> i = queue.keys(); i.hasNext(); ) {
      JSONObject p = queue.getJSONObject(i.next());
      if (p.optBoolean("auto")) scheduled++;
      else pending.put(p);
    }
    return new JSONObject()
        .put("owner", owner)
        .put("access", allowed)
        .put("connected", Payments.connected)
        .put("lastDetected", space.optLong("lastDetected"))
        .put("enabled", owner.equals(active()))
        .put("pending", pending)
        .put("scheduled", scheduled)
        .put("sources", values(space.getJSONObject("sources")))
        .put("rules", values(space.getJSONObject("rules")))
        .put("recent", space.getJSONArray("recent"))
        .put("balances", space.getJSONObject("balances"))
        .put("full", queue.length() >= 500);
  }
}
