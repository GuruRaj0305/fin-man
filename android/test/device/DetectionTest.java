package in.gururajhr.folio;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.os.Bundle;
import android.util.Log;
import org.json.JSONObject;

// Disposable emulator only. No network permission, no login, no external payment apps.
public final class DetectionTest extends Activity {
  private static final String OWNER = "[1,\"test\",\"INR\"]";

  @Override
  public void onCreate(Bundle state) {
    super.onCreate(state);
    new Thread(
            () -> {
              try {
                for (int i = 0; i < 80 && !Payments.connected; i++) Thread.sleep(250);
                if (!Payments.connected || !Vault.permission(this))
                  throw new IllegalStateException("Listener unavailable");
                synchronized (Vault.class) {
                  Vault vault = new Vault(this);
                  vault.activate(OWNER);
                  vault.space(OWNER).getJSONObject("sources").put(getPackageName(), "Fixture");
                  vault.save();
                }
                NotificationManager nm = getSystemService(NotificationManager.class);
                nm.createNotificationChannel(
                    new NotificationChannel(
                        "fixture", "Fixture", NotificationManager.IMPORTANCE_DEFAULT));
                nm.notify(
                    123,
                    new Notification.Builder(this, "fixture")
                        .setSmallIcon(android.R.drawable.ic_dialog_info)
                        .setContentTitle("Payment successful")
                        .setContentText(
                            "INR 250 debited from A/c XX1234 to Green Corner. UTR 001234567890")
                        .build());
                for (int i = 0; i < 60; i++) {
                  Thread.sleep(250);
                  synchronized (Vault.class) {
                    JSONObject status = new Vault(this).status(OWNER);
                    JSONObject entry = status.getJSONArray("pending").optJSONObject(0);
                    if (entry == null) continue;
                    if (entry.getLong("amount") != 25000
                        || !"001234567890".equals(entry.getString("reference"))
                        || !"Green Corner".equals(entry.getString("merchant"))
                        || !"1234".equals(entry.getString("mask"))
                        || !"out".equals(entry.getString("direction"))
                        || status.getInt("scheduled") != 0)
                      throw new IllegalStateException("Incorrect draft");
                    Log.i("FolioFixture", "Payment notification captured");
                    return;
                  }
                }
                throw new IllegalStateException("No draft detected");
              } catch (Exception e) {
                Log.e("FolioFixture", "Detection test failed", e);
              }
            })
        .start();
  }
}
