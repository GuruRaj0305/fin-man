package in.gururajhr.folio;

import java.math.BigDecimal;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Extract only payment fields. The text of an alert never leaves this method. */
final class PaymentAlert {
  private static final Pattern SKIP =
      Pattern.compile(
          "(?i)\\b(otp|one[-"
              + " ]?time|pin|password|passcode|verification|cvv|code|authenticate|mandate"
              + " request|collect"
              + " request|request(?:ed)?|declined|cancelled|canceled|failed|unsuccessful|pending|scheduled|reversed|processing|will"
              + " be|not (?:paid|debited|successful|received)|due|reminder|offer|reward"
              + " points|limit increased|pay now)\\b");
  private static final Pattern AMOUNT =
      Pattern.compile(
          "(?i)(?:₹|\\bINR|\\bRs\\.?)\\s*((?:[0-9]{1,3}(?:,[0-9]{2,3})*,[0-9]{3}|[0-9]+)(?:\\.[0-9]{1,2})?)(?![0-9]|[.,][0-9])");
  private static final Pattern MASK =
      Pattern.compile(
          "(?i)(?:(?:[x*•●×]["
              + " -]*){2,24}([0-9]{2,4})|\\b(?:a/c|acct?|account|card|ending)(?:\\s+(?:ending|in|with|no\\.?))*\\s*[:#.-]?\\s*[x*•●×]?\\s*([0-9]{4}))\\b");
  private static final Pattern OUT =
      Pattern.compile(
          "(?i)\\b(paid|debited|spent|sent|withdrawn|withdrawal|transferred|purchased)\\b");
  private static final Pattern IN =
      Pattern.compile("(?i)\\b(received|credited|deposited|refund(?:ed)?|cashback|salary)\\b");
  private static final Pattern SPECIAL =
      Pattern.compile(
          "(?i)\\b(refund(?:ed)?|cashback|atm|emi|sip|loan|mandate|transfer(?:red)?|investment|mutual"
              + " fund|credit card bill|card payment|own account|reversal)\\b");
  private static final Pattern PARTY =
      Pattern.compile(
          "(?i)\\b(?:to|at|from|by)\\s+([\\p{L}][\\p{L}"
              + " &'.-]{1,58}?)(?=\\s+(?:on|via|using|through|towards|from|to|for|ref|upi|txn|utr|rrn|a/c|account|card|at|inr|rs\\.?|₹)\\b|[.,;:!]|$)");
  private static final Pattern BAL =
      Pattern.compile("(?i)\\b(?:avl|avail(?:able)?|closing)\\.?\\s*bal(?:ance)?\\b");
  private static final Pattern[] REFERENCE = {
    Pattern.compile(
        "(?i)\\b(?:utr|rrn|(?:upi|bank)\\s*ref(?:erence)?)\\s*(?:id|no|number)?\\b[\\s.:#-]*([a-z0-9_-]{6,64})(?![a-z0-9_@-])"),
    Pattern.compile(
        "(?i)\\b(?:upi|bank)\\s*(?:txn|transaction)\\s*(?:id|no|number)\\b[\\s.:#-]*([a-z0-9_-]{6,64})(?![a-z0-9_@-])"),
    Pattern.compile(
        "(?i)\\b(?:(?:transaction|txn)\\s*(?:id|no|number|ref(?:erence)?)|ref(?:erence)?(?:\\s*(?:id|no|number))?)\\b[\\s.:#-]*([a-z0-9_-]{6,64})(?![a-z0-9_@-])")
  };

  private static String referenceOf(String text) {
    for (Pattern pattern : REFERENCE) {
      Matcher matches = pattern.matcher(text);
      String found = null;
      while (matches.find()) {
        String candidate = matches.group(1).toUpperCase(Locale.ROOT);
        if (!candidate.matches("(?=.*[0-9])[A-Z0-9]+(?:[-_][A-Z0-9]+)*")) continue;
        if (found != null && !found.equals(candidate)) return "";
        found = candidate;
      }
      if (found != null) return found;
    }
    return null;
  }

  final String reference;
  final long amount, balance;
  final String direction, mask, merchant, description;
  final boolean eligible;

  private PaymentAlert(
      long amount,
      long balance,
      String direction,
      String mask,
      String merchant,
      String description,
      boolean eligible,
      String reference) {
    this.reference = reference;
    this.amount = amount;
    this.balance = balance;
    this.direction = direction;
    this.mask = mask;
    this.merchant = merchant;
    this.description = description;
    this.eligible = eligible;
  }

  private static long minor(String value) {
    try {
      long n = new BigDecimal(value.replace(",", "")).movePointRight(2).longValueExact();
      return n >= 0 && n <= 1000000000000L ? n : -1;
    } catch (NumberFormatException | ArithmeticException invalid) {
      return -1;
    }
  }

  static PaymentAlert parse(String input) {
    if (input == null || input.length() > 2048) return null;
    String text = input.replaceAll("\\s+", " ").trim();
    if (SKIP.matcher(text).find() || text.matches("(?i).*([$€£]|\\b(?:USD|GBP|EUR|AED)\\b).*"))
      return null;
    String[] parts = BAL.split(text, 2);
    Matcher amount = AMOUNT.matcher(parts[0]);
    if (!amount.find()) return null;
    long n = minor(amount.group(1));
    if (n <= 0) return null;
    // Some apps repeat the same value in the title and body. Keep it for review only.
    boolean repeated = false;
    while (amount.find()) {
      if (minor(amount.group(1)) != n) return null;
      repeated = true;
    }
    String reference = referenceOf(text);
    boolean incoming = IN.matcher(parts[0]).find(), outgoing = OUT.matcher(parts[0]).find();
    if (incoming == outgoing) return null;
    String direction = incoming ? "in" : "out";
    Matcher account = MASK.matcher(parts[0]);
    String mask = "";
    boolean ambiguous = false;
    if (account.find()) {
      mask = account.group(1) != null ? account.group(1) : account.group(2);
      if (account.find()) {
        mask = "";
        ambiguous = true;
      }
    }
    Matcher parties = PARTY.matcher(parts[0]);
    String merchant = "";
    while (parties.find()) {
      String name = parties.group(1).trim();
      if (name.matches(
          "(?i)(your|my|bank|account|a/c|card|upi|imps|neft|debit card|credit card|.* bank)"))
        continue;
      if (!merchant.isEmpty()) ambiguous = true;
      merchant = name;
    }
    Matcher special = SPECIAL.matcher(parts[0]);
    String classification = special.find() ? special.group().toUpperCase(Locale.ROOT) : "";
    long balance = -1;
    if (parts.length > 1 && parts[1].matches("(?i)^[: .]*(?:₹|INR|Rs\\.?).*")) {
      Matcher found = AMOUNT.matcher(parts[1]);
      if (found.find()) balance = minor(found.group(1));
    }
    boolean salary = parts[0].toLowerCase(Locale.ROOT).contains("salary");
    String description = (classification + " " + (salary ? "Salary " : "") + merchant).trim();
    if (description.isEmpty()) description = incoming ? "Money received" : "Payment";
    boolean eligible =
        !ambiguous
            && !repeated
            && !"".equals(reference)
            && mask.length() == 4
            && classification.isEmpty()
            && !merchant.isEmpty()
            && !parts[0].contains("@");
    return new PaymentAlert(
        n,
        balance,
        direction,
        mask,
        merchant,
        description,
        eligible,
        reference == null || reference.isEmpty() ? null : reference);
  }

  static boolean withinRule(
      boolean eligible, long amount, long limit, String expected, String actual) {
    return eligible && amount > 0 && amount <= limit && expected.equals(actual);
  }

  static String matchKey(String source, String direction, String mask, String merchant) {
    return source + "|" + direction + "|" + mask + "|" + merchant.trim().toLowerCase(Locale.ROOT);
  }
}
