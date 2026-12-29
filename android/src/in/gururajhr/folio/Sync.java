package in.gururajhr.folio;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.webkit.CookieManager;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONArray;
import org.json.JSONObject;

/** Only explicitly authorized matches are sent. All other alerts stay on this phone. */
public final class Sync extends JobService {
  private static final int JOB = 17011;
  private static final ExecutorService worker = Executors.newSingleThreadExecutor();
  private volatile JobParameters current;

  static void schedule(Context context) {
    JobScheduler scheduler = context.getSystemService(JobScheduler.class);
    scheduler.schedule(
        new JobInfo.Builder(JOB, new ComponentName(context, Sync.class))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setBackoffCriteria(30000, JobInfo.BACKOFF_POLICY_EXPONENTIAL)
            .build());
  }

  @Override
  public boolean onStartJob(JobParameters job) {
    current = job;
    worker.execute(
        () -> {
          boolean retry = false;
          try {
            while (current == job && Vault.permission(this)) {
              int result = sendNext();
              if (result == 0) break;
              if (result < 0) {
                retry = true;
                break;
              }
            }
          } catch (Exception error) {
            MainActivity.storageError();
            retry = true;
          } finally {
            if (current == job) jobFinished(job, retry);
            MainActivity.refresh();
          }
        });
    return true;
  }

  @Override
  public boolean onStopJob(JobParameters job) {
    if (current == job) current = null;
    return true;
  }

  private int sendNext() throws Exception {
    String owner, id = null;
    JSONObject event, rule;
    synchronized (Vault.class) {
      Vault vault = new Vault(this);
      owner = vault.active();
      if (owner.isEmpty()) return 0;
      JSONObject space = vault.space(owner);
      JSONObject queue = space.getJSONObject("queue");
      for (Iterator<String> i = queue.keys(); i.hasNext(); ) {
        String candidate = i.next();
        if (queue.getJSONObject(candidate).optBoolean("auto")) {
          id = candidate;
          break;
        }
      }
      if (id == null) return 0;
      event = queue.getJSONObject(id);
      rule = Vault.rule(space, event);
    }
    if (rule != null && !Vault.permission(this)) return 0;
    int status = rule == null ? 400 : post(owner, id, event, rule);
    synchronized (Vault.class) {
      Vault vault = new Vault(this);
      JSONObject space = vault.space(owner);
      JSONObject queue = space.getJSONObject("queue");
      if (status == 201) {
        queue.remove(id);
        JSONArray recent = space.getJSONArray("recent");
        recent.put(id);
        if (recent.length() > 100) recent.remove(0);
      } else if (queue.has(id)) {
        JSONObject row = queue.getJSONObject(id);
        int attempts = row.optInt("attempts") + 1;
        if ((status >= 500 || status == 429) && attempts < 4 && row.optBoolean("auto")) {
          row.put("attempts", attempts);
          vault.save();
          return -1;
        }
        // Session expiry, ambiguity, duplicate or rejected category: require human review.
        row.remove("auto");
        row.put("needsReview", true);
        if (status == 401 && owner.equals(vault.active())) {
          vault.activate("");
          Vault.pause(space);
        }
      }
      vault.save();
    }
    return 1;
  }

  private int post(String owner, String id, JSONObject event, JSONObject rule) throws Exception {
    JSONArray workspace = new JSONArray(owner);
    if (!workspace.getString(2).equals("INR")) return 400;
    JSONObject tx =
        new JSONObject()
            .put("type", "in".equals(event.getString("direction")) ? "income" : "expense")
            .put("account_id", rule.getString("account"))
            .put("category_id", rule.getString("category"))
            .put("amount", event.getLong("amount"))
            .put("date", event.getString("date"))
            .put("note", event.getString("merchant"));
    JSONObject payload =
        new JSONObject()
            .put("userId", workspace.getLong(0))
            .put("currency", "INR")
            .put(
                "items",
                new JSONArray()
                    .put(
                        new JSONObject()
                            .put("id", id)
                            .put("reference", event.opt("reference"))
                            .put("accountEnding", event.getString("mask"))
                            .put("transaction", tx)));
    String endpoint = Vault.ORIGIN + "/api/v1/activity/approve";
    String cookies = CookieManager.getInstance().getCookie(endpoint);
    if (cookies == null || cookies.isEmpty()) return 401;
    HttpsURLConnection conn = (HttpsURLConnection) new URL(endpoint).openConnection();
    try {
      conn.setInstanceFollowRedirects(false);
      conn.setRequestMethod("POST");
      conn.setConnectTimeout(12000);
      conn.setReadTimeout(15000);
      conn.setRequestProperty("Origin", Vault.ORIGIN);
      conn.setRequestProperty("X-Finance-Client", "web");
      conn.setRequestProperty("X-Finance-Timezone", TimeZone.getDefault().getID());
      conn.setRequestProperty("Content-Type", "application/json");
      conn.setRequestProperty("Cookie", cookies);
      conn.setDoOutput(true);
      byte[] body = payload.toString().getBytes(StandardCharsets.UTF_8);
      conn.setFixedLengthStreamingMode(body.length);
      try (OutputStream out = conn.getOutputStream()) {
        out.write(body);
      }
      return conn.getResponseCode();
    } catch (java.io.IOException offline) {
      return 503;
    } finally {
      conn.disconnect();
    }
  }
}
