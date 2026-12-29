package in.gururajhr.folio;

public final class PaymentAlertTest {
  public static void main(String[] args) {
    PaymentAlert p =
        PaymentAlert.parse(
            "₹1,23,450.50 debited from A/c XX8123 to Swiggy on 25-12-26. Ref 1283213. Avl bal: INR"
                + " 9000");
    assert p != null && p.amount == 12345050 && p.balance == 900000;
    assert p.direction.equals("out") && p.mask.equals("8123") && p.eligible;
    assert p.description.equals("Swiggy");
    PaymentAlert partial = PaymentAlert.parse("Paid INR 75 to Cafe from 432101 XXXXXXXX67");
    assert partial.amount == 7500 && partial.mask.equals("67") && !partial.eligible;
    PaymentAlert full = PaymentAlert.parse("Paid INR 75 to Cafe from card ending in 0067");
    assert full.mask.equals("0067") && full.eligible;
    assert PaymentAlert.parse("Paid ₹75 to Cafe from XX0067 to XX1267").mask.isEmpty();
    assert "001234567890"
        .equals(
            PaymentAlert.parse(
                    "Payment successful. INR 250 debited from A/c XX1234 to Green Corner. UPI"
                        + " Transaction ID TXN123456. UTR 001234567890")
                .reference);
    assert "1283213".equals(p.reference);
    assert "001233445566"
        .equals(
            PaymentAlert.parse(
                    "Paid INR 250 to Swiggy. Transaction ID: T123456. UPI Ref no. 001233445566")
                .reference);
    assert "ABC12345".equals(PaymentAlert.parse("Paid INR 25 to Cafe. Txn ID: abc12345").reference);
    assert PaymentAlert.parse("Paid INR 50. UPI ID: 9876543210@bank").reference == null;
    assert !PaymentAlert.parse("INR 200. Paid INR 200 to Cafe from XX4321").eligible;
    assert !PaymentAlert.parse("Paid ₹50 from XX1234 to Cafe. UTR 123456. UTR 456789").eligible;
    PaymentAlert q = PaymentAlert.parse("INR 500.00 credited to A/c XX2222 from Rahul for EMI");
    assert q != null
        && q.direction.equals("in")
        && q.description.equals("EMI Rahul")
        && !q.eligible;
    assert !PaymentAlert.parse("Paid ₹230 to Swiggy").eligible;
    assert !PaymentAlert.parse("Paid INR 100 from XX8123 to XX1234").eligible;
    assert !PaymentAlert.parse("Received ₹350 from sam@upi").eligible;
    for (String bad :
        new String[] {
          "OTP 564123 paid INR 10",
          "Balance: ₹200",
          "Payment failed. Sent ₹500",
          "Received Rs. 5.456",
          "Paid INR 300 cashback ₹50",
          "₹500 will be debited",
          "Sent $100",
          "₹500 payment request",
          "Paid INR 35 pending",
          "Credited INR 50. UPI PIN",
          "Paid INR 0",
          "Sent INR 5 to Bob. Received INR 6 from Sam",
          "Received Rs. 1,25"
        }) {
      assert PaymentAlert.parse(bad) == null : "Unexpected accepted fixture";
    }
    assert !PaymentAlert.matchKey("bank", "out", "8123", "Swiggy")
        .equals(PaymentAlert.matchKey("bank", "in", "8123", "Swiggy"));
    String rule = PaymentAlert.matchKey("bank", "out", "8123", "Swiggy");
    assert PaymentAlert.withinRule(
        true, 500, 500, rule, PaymentAlert.matchKey("bank", "out", "8123", "swiggy"));
    assert !PaymentAlert.withinRule(true, 501, 500, rule, rule);
    assert !PaymentAlert.withinRule(false, 200, 500, rule, rule);
    assert !PaymentAlert.withinRule(
        true, 200, 500, rule, PaymentAlert.matchKey("bank", "out", "8199", "Swiggy"));
    assert !PaymentAlert.withinRule(
        true, 200, 500, rule, PaymentAlert.matchKey("bank", "out", "8123", "Zomato"));
    assert !PaymentAlert.withinRule(
        true, 200, 500, rule, PaymentAlert.matchKey("other", "out", "8123", "Swiggy"));
    System.out.println("Payment alert tests passed");
  }
}
