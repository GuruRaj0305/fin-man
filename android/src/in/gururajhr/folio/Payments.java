package in.gururajhr.folio;

import android.app.Notification;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.ZoneId;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

public final class Payments extends NotificationListenerService {
  static volatile boolean connected;
  private static final ExecutorService worker = Executors.newSingleThreadExecutor();

  @Override
  public void onListenerDisconnected() {
    connected = false;
    MainActivity.refresh();
  }

  @Override
  public void onListenerConnected() {
    connected = true;
    MainActivity.refresh();
    Sync.schedule(this);
  }

  @Override
  public void onNotificationPosted(StatusBarNotification alert) {
    if (alert == null || (alert.getNotification().flags & Notification.FLAG_GROUP_SUMMARY) != 0)
      return;
    worker.execute(() -> capture(alert));
  }

  private void capture(StatusBarNotification alert) {
    try {
      synchronized (Vault.class) {
        Vault vault = new Vault(this);
        String owner = vault.active();
        if (owner.isEmpty() || !Vault.permission(this)) return;
        JSONObject space = vault.space(owner);
        String source = alert.getPackageName();
        if (!space.getJSONObject("sources").has(source)) return;
        Bundle extras = alert.getNotification().extras;
        CharSequence title = extras.getCharSequence(Notification.EXTRA_TITLE, "");
        CharSequence body = extras.getCharSequence(Notification.EXTRA_BIG_TEXT);
        if (body == null) body = extras.getCharSequence(Notification.EXTRA_TEXT, "");
        String message = title + ". " + body;
        PaymentAlert p = PaymentAlert.parse(message);
        if (p == null) return;
        String date =
            Instant.ofEpochMilli(alert.getPostTime())
                .atZone(ZoneId.systemDefault())
                .toLocalDate()
                .toString();
        // Repeated updates of one notification must not create repeated drafts.
        String fingerprint =
            UUID.nameUUIDFromBytes(
                    (alert.getKey() + "|" + date + "|" + message).getBytes(StandardCharsets.UTF_8))
                .toString();
        JSONArray seen = space.getJSONArray("seen");
        for (int i = 0; i < seen.length(); i++) if (fingerprint.equals(seen.getString(i))) return;
        JSONObject queue = space.getJSONObject("queue");
        if (queue.length() >= 500) return;
        String id = UUID.randomUUID().toString();
        JSONObject event =
            new JSONObject()
                .put("id", id)
                .put("source", source)
                .put("app", space.getJSONObject("sources").getString(source))
                .put("date", date)
                .put("reference", p.reference)
                .put("amount", p.amount)
                .put("direction", p.direction)
                .put("description", p.description)
                .put("merchant", p.merchant)
                .put("mask", p.mask)
                .put("eligible", p.eligible);
        if (Vault.rule(space, event) != null) event.put("auto", true);
        if (p.balance >= 0 && p.mask.length() == 4)
          space
              .getJSONObject("balances")
              .put(
                  p.mask,
                  new JSONObject().put("date", date).put("amount", p.balance).put("id", id));
        space.put("lastDetected", alert.getPostTime());
        queue.put(id, event);
        seen.put(fingerprint);
        if (seen.length() > 1000) seen.remove(0);
        vault.save();
        if (event.optBoolean("auto")) Sync.schedule(this);
      }
      MainActivity.refresh();
    } catch (Exception unavailable) {
      // Never send or log an unparsed notification.
      MainActivity.storageError();
    }
  }
}
