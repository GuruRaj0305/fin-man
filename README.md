# Folio · Personal finance

A personal finance tracker with private user workspaces and an administrator user monitor, for desktop Linux and Android Chrome. React 18, TypeScript, Vite, React Router, TanStack Query, Tailwind CSS, Recharts, and a PWA shell with Express 5 on Cloudflare Workers and D1. Indian mobile numbers and one-time codes handle registration and sign-in. Local development works without SMS charges. Production uses Fast2SMS.

**The app was built and verified locally, then deployed to Cloudflare with explicit owner authorization. Setup and test scripts remain local-only. See the production deployment record below.**

## Prerequisites

- Linux, Node **20.19+**, and npm **10+**. Node 22 LTS or newer is recommended. The pinned Wrangler/Miniflare versions support the requested Node 20 baseline; upgrade their versions and Workers types together when you upgrade the runtime.
- Chrome/Chromium for end-to-end tests. The configuration uses `/usr/bin/google-chrome` when installed. Otherwise run `npx playwright install chromium`, or set `PLAYWRIGHT_CHROMIUM_EXECUTABLE=/absolute/path/to/chromium`.
- An internet connection for the initial npm install. Local development requires neither a Cloudflare login nor Cloudflare credentials.

## Run locally

From this repository root:

```sh
npm ci
npm run local:init
npm run db:migrate:local
npm run dev
```

Open **http://localhost:5179**. Enter your 10-digit Indian mobile number, select **Send OTP** and enter the six-digit code printed by the local API terminal. New users then enter a display name. The first verified user on an empty development database becomes the administrator. Existing users should [link their workspace](#moving-existing-workspaces-to-mobile-sign-in) before creating a new one. Vite proxies `/api` to the Worker at `127.0.0.1:8787`.

Development and preview bind to `localhost` so the printed browser URL matches `APP_ORIGIN`. Opening `http://127.0.0.1:5179` instead uses a different origin and sign-in writes return 403. Open the `localhost` URL to resolve this. The Worker's local configuration comes from `apps/api/.env`, not the repository-root `.env`.

`local:init` creates `apps/api/.env` with a random 48-byte session secret and mode `0600`. It migrates a legacy `apps/api/.dev.vars` file, preserving existing values and adding blank OTP fields. If both files exist, merge them into `apps/api/.env` first. The example is [apps/api/.env.example](apps/api/.env.example). Secret values must never be committed. Vite has no secrets; `VITE_API_BASE` optionally changes the **same-origin path** from `/api/v1`. Cross-origin API URLs are intentionally rejected so session and CSRF behavior stays predictable.

For a demo, before entering any real records:

```sh
npm run db:seed:local
```

The seed adds four accounts, three months of transactions, a loan, three holdings with entries and valuation history, a goal, and budgets. It does not create a user. It refuses to seed if finance records already exist. Demo data is inserted into local D1 only.

To start fresh, **stop the dev server and export anything you want to keep first**:

```sh
npm run db:reset:local
# Optional, only if you want another demo:
npm run db:seed:local
npm run dev
```

Reset permanently removes the dedicated `apps/api/.wrangler/state` directory, including local users and sessions, and reapplies migrations. It cannot target a remote database. An E2E reset uses a separate `.local/e2e-d1` directory and never resets your development data.

If you change the web port, update `APP_ORIGIN` in `.env` and `wrangler.toml`, and the Vite port in `apps/web/vite.config.ts`. `API_PROXY_PORT` can override the local proxy target port. Do not run a second server on occupied ports.

## Accounts and the admin monitor

Sign-in and registration start with the same mobile number form. The API normalizes local and +91 formats. After OTP verification, returning users go directly to their workspace. New users go to `/welcome` to preview their profile and choose a name for their private workspace. They can select **Change number** before creating it. Reloading or leaving before creating the workspace requires fresh verification because the one-time registration ticket stays in memory. Each workspace starts with standard categories. Each user has separate financial records, imports, exports and sessions. Browser query caches are keyed by user and cleared when switching accounts.

Select your initial in the top-right corner to open the account menu. **Profile** opens `/profile`, where you can edit your display name, check your verified mobile number and last sign-in, and manage active sessions. Sign-in uses mobile OTP only. **Sign out other sessions** keeps this session open. **Log out everywhere** ends all your sessions, including this one. The menu’s **Sign out** action ends just the current session.

The administrator sees **Admin monitor** in the sidebar (or the mobile **More** menu). It lists registered users with name, mobile number, role, joined date, last sign-in, and unexpired session counts. Search, pagination, refresh, and 30-second updates are available. A session count is not a live online indicator. This first version provides a read-only user list; administrator access does not grant access to another user's financial records. Role changes, account deletion, and user suspension are not exposed.

## Getting started

After creating a workspace, choose any combination of interests. These choices tailor the checklist and order the account options. Every feature stays available. Choose a bank account, savings account, cash wallet or credit card to enter manually. Flexible cash needs no starting balance. **Skip for now** opens Overview without creating a financial record. Skipping the interests question gives you a basic account and transaction checklist.

The checklist opens the relevant forms and checks off steps using saved records across all months. It disappears when every step is complete. Use **Dismiss** to hide it earlier. Under **Settings → Getting started**, you can change your interests, show or hide an unfinished checklist, or replay the five-step tour. Overview offers actions in place of empty charts until there is activity to show.

Saved interests, the current setup step and checklist visibility follow your sign-in across devices. An unfinished form stays local to the current screen. **Continue without saving** lets you leave setup if saving fails or you go offline. Setup resumes from the last saved step on reload. Existing workspaces keep their dashboard, with an optional **Start setup** invitation if empty.

## Guided entry on mobile

On screens up to 760 px wide, new accounts, cards, loans, payments, investments, budgets, goals and cash losses open in a sheet like Quick Add. Tap a suggested amount or a choice to advance, or use the keypad and **Continue**. For example, when you choose **Flexible** for a cash wallet, Folio skips the opening balance. When only one account qualifies for a payment, check its name on the review screen.

Use **Back** to revisit earlier steps or tap a pencil on the review screen to change a value. Nothing is recorded until you confirm. **Full form** carries your draft into the standard layout. For transactions, this switch is on the amount screen. Closing the sheet discards the draft. Desktop forms and existing record edits keep their standard layout.

## Smart Activity

Open **Quick Add → Smart Add** or go to **Activity**. Paste a completed payment message or type a sentence like “Paid ₹350 to Swiggy from HDFC yesterday”, then tap **Review payment**. You can also choose a PNG, JPEG or WebP screenshot up to 10 MB. English text recognition runs in your browser. Opening Smart Add starts loading the reader from Folio while you choose a screenshot. Browsers reporting Data Saver wait until you choose an image. The browser can cache the English model locally and reuse the reader across scans for up to a minute of inactivity. Leaving the Transactions screen releases the reader. While the screenshot is being read, the dialog shows scan progress. Close the dialog to cancel. A single detected amount is filled in automatically. Tap the amount on the review screen to correct it before approval. If Folio needs help reading the payment, correct the text and tap **Review payment**. Choose any missing account or category, then verify the summary and date. **Edit details** changes one field at a time. Use **Keep for later** to save a partial draft.

For dark screenshots, Smart Add adjusts contrast on a copy and retries the original image if confidence is low or key details are missing. On receipts with **Paid to** and **Debited from** rows, Smart Add checks both right-aligned rupee amounts. It reads the digits separately from the ₹ symbol. If Smart Add finds different amounts, check the original receipt and choose the correct amount or tap **Enter another amount**.

Smart Add uses past payments to suggest a merchant’s category. It checks each new receipt or message for the account name or ending. If the account is missing or unclear, Folio asks you to choose. Folio automatically remembers approved merchant categories and recognizes confirmed four-digit endings when they appear again.

In **Accounts**, add the optional last four digits when creating or editing a bank or savings account. Use **Credit cards** for a card’s own ending. If only two or three digits are visible, a unique match against saved endings is a suggestion for review only. Multiple matches require a choice. Masked number prefixes are excluded from the payment amount.

Smart Add recognizes labelled UPI transaction IDs, UTRs, RRNs and bank references from receipts, messages, statements and supported Android alerts. Tap **Transaction ID** to correct or remove a misread value before approval. IDs keep leading zeros and use uppercase. Each saved ID can only be used once per user across transactions, loan collections and investments. Search Activity by ID or view a saved payment’s details. No IDs are inferred for earlier records.

On supported Android Chrome installations, sign in and choose Folio from the system share sheet to send a message, image or CSV to the same review flow. Open the installed app with its latest update first. Shared content expires after two minutes or when the service worker stops. The browser app has no background access to SMS, notifications or bank accounts. The optional Android companion can process selected payment notifications with your permission.

**Import statement** accepts a comma-separated bank or card CSV up to 2 MB and 500 rows. Check the account and detected columns. Use day/month/year or ISO dates and either debit and credit columns, a signed amount, or an amount with a transaction type. Use the workspace currency. No currency conversion takes place.

- **Ready** lists recognized expenses and income. Inspect the list and confirm before recording them together. Other items stay pending. The server validates the entire batch before saving it.
- **Review** includes uncertain matches, screenshots, transfers, card refunds, loan payments, collections and investment purchases. ATM withdrawals can transfer money to a flexible wallet. Check the interest split on an EMI. Shared collections still require the shared loan confirmation. Investment purchases update the holding only and leave bank balances unchanged.
- **Duplicates** flags the same date, amount, account and direction in the inbox or saved ledger, including either side of a transfer. Ignore a repeated payment or explicitly confirm a separate payment of the same amount. Different posting dates can prevent a match.

Smart Add reads screenshots, messages and CSV files on your device. When you start review, Folio saves the extracted fields, including the note and any transaction ID, to your signed-in workspace. The original files and messages stay on your device. Never paste a PIN or OTP. Review the extracted details before approval. Only manual approvals and explicitly enabled automatic rules change financial records.

Your pending payments and learned matches are stored on the server for your workspace and currency. They survive clearing site data and are available when you sign in on another device. Saving requires a connection. Each workspace learns from its own approvals. The inbox stays outside JSON backups. The separate CSV importer in Settings retains its original behavior.

If you used an earlier version, open **Activity** in the original browser and choose **Move to workspace** before clearing site data. Folio moves that workspace’s local drafts and learning data after you choose to do so. Existing server choices take priority. Folio removes the old browser record after a successful move. Repeat in each browser and currency with local data.

### Folio Smart on Android

Install [Folio Smart for Android 9 or later](https://foliosmart.app/folio-smart.apk) from the Smart site. Open the app, sign in to your existing account and go to **Activity → Set up payment alerts → Choose trusted apps**. Select the payment apps you actually use and grant Android notification access only if you are comfortable with that permission. The panel shows whether the listener is connected and when it last detected a payment. Install the latest APK to capture transaction IDs from new alerts. Android may restrict this permission for sideloaded apps. You can still use Smart Add without it.

- Android grants broad notification access. The companion filters by your chosen app packages before reading text. It recognizes English INR alerts with a clear incoming or outgoing amount. It skips group summaries, security messages, requests, failed payments and ambiguous amounts. Some apps hide or omit payment details. Check statements for gaps.
- The native queue uses Android Keystore encryption. Original notification text stays out of the database and network requests. When you open Folio, extracted drafts sync to your signed-in workspace. The phone keeps pending alerts until the server confirms the sync. Android automatic rules and app permissions stay on the phone. No SMS permission is requested.
- Review the first payment. For an eligible bank or savings payment with an identifiable merchant and account ending, tick **Automatically record** before approving to save a rule. It applies only to the same app, direction, merchant and last four digits, up to the amount approved. Special payments such as transfers, refunds and EMIs still require review.
- Matching payments use the signed-in Smart session. The Android app sends the last four digits with automatic approvals so the server can return changed or ambiguous account matches to review. These digits are not added to the transaction. Android schedules uploads when connected. Rejected or duplicate payments return to review. The dashboard counts recent automatic entries and drafts. Activity shows possible discrepancies against the latest available balance when supplied. A bank hold, missing alert or a later entry can also cause a difference.
- Open **Payment alerts** to remove a rule or pause capture. Revoke notification access in Android settings to stop the system listener. **Automatically recorded → Undo** asks before deleting a live transaction. Sign-out pauses capture. Install the latest signed APK over the existing app to upgrade without clearing local settings.

### Smart branch deployment

The production address for Folio Smart is **https://foliosmart.app**. Its Android WebView, background payment sync and web sign-in all use that same origin. Register the apex with the `folio-finance-smart` Pages project and point the proxied CNAME `@` to `folio-finance-smart.pages.dev`. Keep the API behind the Pages service binding and use the relative path `/api/v1`. The separate `main` project has its own origin.

Cookies, installed web apps and browser storage belong to the hostname where they were created. Sign in again on the new site and update the Android APK in place using the same signing key. Move any browser-only Smart Activity drafts to the workspace on the original device before switching. For accounts without a verified number, follow [the mobile sign-in migration instructions](#moving-existing-workspaces-to-mobile-sign-in) before creating a new workspace.

Pushes to `smart` run [the Smart workflow](.github/workflows/smart.yml). It builds the Smart website, runs tests against disposable databases, compiles the Android app and tests an installation with a disposable signing key on an emulator. Only the latest verified revision can publish. The deploy job signs the tested APK, verifies the destination, updates the private `folio-finance-smart-api` Worker and publishes the website and APK to the `folio-finance-smart` Pages project. Read-only smoke checks compare the served website and APK with the release files. The `main` workflow is separate.

**Both sites use the live `folio-finance` D1 database.** Sign in separately with the same account. Approvals, edits, deletions and imports affect both sites. Normal pushes verify the required tables without changing the database. The Smart Worker has its own session secret and origin. Use Smart for JSON backups that include payment references and bank endings. Restoring a backup from the original site cannot recover data omitted from it.

For the mobile sign-in release, confirm the database is current through migration 0014. Set the GitHub `smart` environment variable `FOLIO_SMART_MIGRATION_SHA` to the approved release commit to apply only migrations 0015–0017. The workflow checks for OTP secrets and the new domain before recording a D1 recovery bookmark and applying any pending migrations in this set. Clear the variable after release. Review outstanding drafts before retiring the previous subdomain.

The GitHub environment `smart` allows only the `smart` branch. Keep `FOLIO_KEYSTORE_BASE64` and `FOLIO_KEY_PASSWORD` in its secrets and maintain a private backup of the signing key. Cloudflare uses the existing repository token and account ID. Never commit signing material. The APK version code uses the workflow run number. The signing certificate SHA-256 fingerprint is `7b57f84194a5b1acd48ef4cabd88571e4af6d87494990add9679fd56ba671603`.

For local verification, run `VITE_FOLIO_SMART_SITE=1 npm run test:e2e` and `bash android/build.sh` with JDK 17, Android SDK platform 35 and build-tools 35.0.0. Set `ANDROID_HOME` to the SDK. The unsigned package goes to `.local/folio-unsigned.apk`. The verification job never receives deployment credentials.

## Flexible cash

On an existing local installation, run `npm run db:migrate:local` to apply `0012_flexible_cash.sql`. Existing cash wallets keep balance tracking. New cash wallets created in the app default to **Flexible**.

- Choose **Cash** in Quick Add or in the full transaction form. With a single eligible bank account, tap **Use cash** on the category screen. If you have no active cash wallet, the first saved entry creates one. Cancelling leaves your accounts untouched.
- Open **Accounts → Cash** to record spending, income or a loss. The wallet shows this month’s activity, with all-time totals available on demand. Flexible wallets have no opening balance requirement or running balance and are excluded from current and historical net worth.
- Regular purchases and income count in reports. Choose **Lost cash** from the cash expense choices or **Record lost cash** on the wallet to log missing money separately. A loss reduces an exact wallet balance and stays outside spending, budgets and income. Use the **Lost cash** activity filter to find, edit or delete losses.
- Use **Transfer** for ATM withdrawals and deposits. For example, moving ₹1,000 from a bank to flexible cash reduces the tracked bank balance by ₹1,000. Logging a ₹200 cash purchase later adds ₹200 to spending without debiting the bank again.
- To change modes, edit a cash wallet and choose **Flexible** or **Track balance**. This keeps the transaction history and recalculates net worth for all recorded dates. When you turn balance tracking on, check the opening amount against the activity you logged.

JSON backups include the wallet setting and cash losses. The transaction CSV lists losses as `cash_loss`. JSON restore preserves them as separate records.

## Credit cards

On an existing local installation, run `npm run db:migrate:local` to apply pending migrations, including `0009_shared_card_limits.sql`. Open **Credit cards** in the sidebar or the first tab on the mobile bottom bar. On mobile, tap **Folio** in the header to return to Overview. You can also open Credit cards from **Accounts**.

1. Choose **Add credit card**. Enter a nickname, credit limit, statement day and payment due day. The last four digits are optional. Keep full numbers, PINs and security codes out of Folio.
2. Set **Track from** to the first day you want to record. Enter any debt already outstanding as a positive **Opening debt**. For an existing unpaid bill, start on its closing date with the amount owed at that time and add subsequent activity only. The opening debt reduces net worth without creating an expense.
3. **Add purchase** posts an expense to the card. Include interest and fees as separate expenses when charged. **Record refund** reduces spending in the selected expense category on the date of the credit. Quick add, reports, budgets and CSV use the same rules.
4. **Record payment** after paying the issuer. Choose an active bank, savings or cash account and enter the actual amount, including partial payments. An ordinary transfer to the card has the same effect. It reduces the source balance and the debt together. Recording both would duplicate the payment. Excess payments and refunds leave a credit balance. The available credit estimate is capped at the configured limit.
5. Use **Statement period** to filter transactions and export a cycle as CSV. Each closing balance carries prior unpaid charges forward, so avoid adding statement totals together. Edit or delete an entry to correct a mistake. Settle the balance to archive a card and restore it to add activity. Cards with transactions retain their history.

Folio estimates the last 12 statements using recorded posting dates. Closing dates are inclusive. The next occurrence of the due day after each close is used, with days beyond month-end moved to the last day of that month. Payments and refunds are applied to the oldest charges first. Overdue amounts are unpaid statement balances past the estimated date. Your issuer determines actual due dates, minimum payments, fees and refund treatment. Changing cycle settings or past entries recalculates statement history. Folio has no issuer connection and sends no payments.

### Shared credit limits

When an issuer gives several cards one credit line, choose **Credit cards → Create shared limit**. Enter a name and the total limit once, select the cards and save. You can also create a limit first and select it under **Limit type** when adding or editing a card. Cards with the same individual limit stay independent until you link them.

For example, two cards with ₹10,000 and ₹15,000 outstanding against a shared ₹1,00,000 limit both show ₹75,000 available. The page counts the limit once. Each card keeps its own transactions, statement and due dates. Payments and refunds free up shared credit as they reduce that card’s debt. Any excess stays on that card. Linking cards leaves net worth unchanged.

Use **Edit** beside the shared limit to change the amount or which cards share it. Unchecking a card or removing the group restores individual limits and keeps all activity. For cards added directly to a group, the original shared amount is saved as the individual limit. You can edit it after unlinking. A group with no active cards is excluded from available credit.

The API and JSON backup use account type `credit_card` with a `card` object and a signed opening balance. Negative balances represent debt. The optional `card.limit_id` links to a row in `card_limits`. Card refunds use transaction type `refund` and an expense category. Payments use `transfer`. The D1 migrations extend account and transaction rows with `credit_cards` and `card_refunds` tables. Use the API or JSON export for the complete ledger, since the parent tables alone omit these distinctions.

## Bank and lender EMI plans

Run `npm run db:migrate:local` once on an existing installation to apply `0010_flexible_loans.sql`. Existing loans retain their original terms and payments.

1. Open **Loans → Add loan**. Give each purchase or withdrawal a name. Enter the lender, amount received and start date. **Financed fee** adds a fee to the amount owed. Leave it blank for fees you paid separately or already included in the principal.
2. For an existing loan, select **Already repaying this loan**. Enter the balance date and either the remaining principal or the principal already repaid. Tracking begins on that date. Earlier payments create no bank entries or expenses. If you only know the current balance, you can start today with that balance as principal.
3. Rate, EMI, tenure and first payment date are optional. Leave the rate blank if unknown. Enter 0 for interest-free plans. A known rate and original term can calculate the EMI. With an EMI and original term, you can opt into an estimated rate. The estimate assumes equal monthly payments and uses the financed principal. Check it against the lender’s terms.
4. Use **Add EMI plan** beside a lender for each additional plan. Plans with the same lender and currency appear together. If the lender is blank, Folio groups by account name. The totals cover active balances and known monthly EMIs, with any missing EMIs flagged. Each plan has its own payment dates, history and balance.
5. Open a plan and select **Record payment**. For an EMI, enter the amount and choose the interest, principal portion or outstanding principal after payment from your statement. Folio calculates the other amounts. An optional automatic split is available when a rate is set. Choose **Prepayment** for extra principal only. Each payment on your own loan creates one expense. Delete the latest payment first to correct a mistake.

For example, a ₹30,000 transfer and ₹1,062 financed fee give ₹31,062 financed. With ₹16,205.34 remaining at the start of tracking, the opening principal paid is ₹14,856.66. Only ₹16,205.34 counts towards outstanding debt.

The API stores `principal` inclusive of `financed_fee`. An optional `balance_date` and `opening_paid` carry prior progress forward. `first_due_date` anchors the first unpaid instalment at the start of tracking. A null `rate_bps` means unknown. Set `rate_estimated` to opt into estimating from `emi` and `tenure_months`. For a manual EMI split, send the `interest` component in minor units, including an explicit zero for a principal-only EMI.

## Taking a loan for someone else

Run `npm run db:migrate:local` on an existing local installation to apply `0011_loans_for_others.sql`. The lender debt stays in your name. Folio records money you have already moved. It does not send money or pay bills.

1. Open **Loans → Add loan** or edit an existing lender plan. Select **I took this loan for someone else** and enter their name. If you start with a statement balance, earlier instalments are treated as settled between you. If you convert a plan with recorded payments, those payments count as money you have covered.
2. Select **Record the deposit and transfer** if the money passed through your accounts. Choose the receiving and sending accounts and the date you passed the money on. Folio records the amount received, excluding any financed fee. Leave this off for a direct purchase, a direct disbursement to your friend, or cash already recorded elsewhere.
3. For private tracking, choose **Record collection** whenever they pay you. Before the first private collection you can instead choose **Share with a connection**. Confirm the total to be repaid, including interest and fees. The suggested total uses your payment history and estimated schedule when available. Your friend sees the total, amount disbursed, date and shared note. Your lender, accounts and bank payment history stay private.
4. Your friend can accept the agreement with no cash entry or record the original amount received into their own account. Either person can propose a repayment. Both must confirm it before balances change. Use **View agreement** for approvals and corrections. The agreed total stays fixed if the lender’s charges change. The loan page flags any difference at payoff.
5. Use **Record lender payment** separately when you pay an EMI or prepay principal. Collections alone never reduce the lender debt. For example, if you collect ₹210 and pay ₹510, **You covered** shows ₹300. With a ₹505 instalment due next, you need ₹805 in total. Extra collections count towards future payments. For a private record, use **Return advance** to record money you gave back.

The lender plan and its collections appear in account activity and stay outside personal income, spending and budgets. Net worth includes the lender balance and the amount recoverable from your friend. The recoverable amount starts with the financed opening balance, adds interest actually paid and subtracts net collections. Excess advances count as a liability. A confirmed agreement limits what you can recover. At payoff, any difference between the actual cost and the agreed total affects your net worth. Private collections and original transfers are included in JSON backups. Shared agreements stay in the original workspaces.

## Loan types and private records

**Loans → Bank & lender loans** tracks borrowing from banks, credit unions, businesses and other lenders with interest, EMI schedules and prepayments. **Lent & borrowed → People & businesses** tracks principal lent or borrowed in either direction. A counterparty does not have to be a friend or a Folio user.

Choose **With a connection** for mutual confirmation using an accepted Folio connection. A request opened from a connection already displays the selected person; there is no second name or mobile number search. Choose **Private record** to manage a person or business yourself with a name and optional contact reference. No connection, account for the counterparty, invitation or approval is created. Private records are visible only to their owner, even if the counterparty later registers or connects. Do not add the same payment again as a shared or bank loan.

Account pickers in loan forms offer **Create account** in a separate tab and **Refresh accounts** within the search field, matching the full transaction form. Refresh preserves the draft and selection. Archived, unavailable or incompatible accounts cannot be submitted; select another eligible account after refreshing.

Private records support a payment that updates a chosen cash/bank/savings account, or **Existing balance — no cash movement** when the original payment is already included elsewhere. Enter only the principal still owed at the opening date; earlier repayments are included in that amount. An opening record works without a bank account. Later partial/full repayments update a chosen active account immediately. Principal affects cash and receivables/liabilities, never income or spending; an opening affects money owed and net worth without posting cash. Future payment/opening dates, invalid chronology, overpayments, foreign accounts and currency/type mismatches are rejected. A due date may be in the future. Private records track principal; record any interest or fees separately as income/expenses. Ordinary shared personal loans are interest-free. Use Bank & lender loans for borrowing with interest/EMI schedules.

Private corrections apply immediately, undoing the latest uncorrected repayment first, or the original payment/opening once its repayments have been corrected. Original records and correction reasons remain in history. Cash reversals use the original account/date, including archived accounts; an opening correction moves no cash. New payments require an active account. Loan history locks the workspace currency and the referenced account type/currency. Private JSON backups contain complete owner-only loan records, repayments and corrections and can restore them in another workspace with portable IDs. Repeated restores do not duplicate cash. Restoring locally retains newer loan history and rejects changed terms; a backup cannot erase recorded loan events. Shared agreements still remain on their original server.

## Connections and personal loans

Apply migration `0006_connections_personal_loans.sql` with `npm run db:migrate:local` before starting the updated API. Existing bank loans/EMIs remain separate from interest-free personal loans.

1. Open **Connections**, search using a friend's full registered mobile number, and send a connection request. Only its recipient can accept or reject it. A declined requester cannot resend, including by blocking/unblocking; the recipient can initiate a new connection. Requests can be cancelled, connections removed, and people blocked/unblocked. Searching does not expose a public member directory, account details, balances, roles or online status.
2. After the connection is accepted, select **Request loan**. Choose whether you lent or borrowed, an active bank/savings/cash account, amount, actual payment date, optional due date, and shared note. Both workspaces must use the same currency. The other person accepts or rejects; accepting requires selecting their own account. **Only confirmation posts the two account entries atomically. Pending/rejected/cancelled requests have no financial effect.** Folio records money that has already moved; it does not send payments or schedule future transfers. Do not also record the principal as an ordinary income/expense transaction.
3. Either participant can propose a partial or full repayment and select their own account. The other confirms the actual payment and chooses their own account, which can differ from the original account. Only one repayment/correction can be pending per loan. Overpayments, future payment dates, and repayments before the latest confirmed payment date are rejected; future due dates are allowed. Settled loans remain visible, and overdue means an agreed due date has passed with principal outstanding.
4. Recording mistakes use **Correct latest repayment** or **Correct loan payment**. The other participant approves or rejects. Approval appends inverse entries in the original accounts on the original payment date, retaining the original event and reason. Undo confirmed repayments from newest to oldest before correcting the original loan. Corrections do not send money or forgive debt. Shared entries cannot be edited/deleted through normal Transactions actions or imports.

Principal movements appear in transaction/account histories and CSV exports, with their own filters. Money lent adds a receivable; money borrowed adds a liability. Principal repayments reduce those amounts. Net worth includes both, while income, spending, budgets and savings-rate calculations exclude principal. Available account cash remains separate from money owed to you. Negative account balances follow the existing ledger behavior; this is a record of payments rather than a payment authorization system.

Removing/blocking a connection cancels pending initial loan requests and prevents new loans. Confirmed loans, repayments and mutual corrections remain available so an existing debt can be settled. Only the two participants can view a shared loan, and each sees only their own selected accounts. Request badges and remote changes refresh every ten seconds while the app is open. Connections use in-app requests. No contacts are uploaded and no invitations are sent by SMS. Other users see only the last four digits in connections and shared loan history. Search and new requests have per-user rate limits; IDs/replays, ownership, account currency/type, accepted connections and repayment allocation are guarded on the server and in D1 transactions/triggers.

Shared history locks its accounts' type/currency and the workspace currency, including after settlement/correction. Accounts can be archived, but new payments require an active account. Connections/shared agreements are retained on the original server; private JSON imports cannot rewrite them. Replacing a private backup must retain accounts referenced by shared history/pending requests. Older backups preserve newer shared events. A backup containing shared entries from another workspace/server is rejected rather than silently losing those balances. JSON/CSV exports include the user's own loan postings, without the other participant's bank details.

## Moving existing workspaces to mobile sign-in

Back up D1 before upgrading. Run `npm run db:migrate:local` locally to apply pending migrations including `0015_mobile_otp.sql` and `0016_workspace_onboarding.sql`. The latter adds per-user setup preferences and advances setup when the first account is saved. Existing users start with no saved preferences. User IDs, roles, connections, private records and shared agreements stay in place. A mobile number can belong to only one workspace. Folio never guesses a login number from names, contacts or bank details.

- **Still signed in** — Open Folio on the signed-in browser or app. Use **Link your mobile**, enter your number and verify the OTP. Only the session that requested this code may complete the link. The first successful link signs out all old sessions and issues a fresh one. Until then, the old session can only link a number or sign out.
- **Signed out everywhere** — Have the database operator verify ownership independently before reserving the number. For development run `npm run mobile:reserve:local` and select the correct local workspace. Then sign in normally and verify the OTP. A prompt for a new workspace name means the number has no linked or reserved account. Stop there if you expected existing records.
- **Production operator** — After verifying ownership and checking the user ID against a private backup, reserve an unclaimed number in D1 with the guarded statement below. Replace both placeholders with the confirmed ten digits and numeric ID. Check that exactly one ID was returned. No public API can choose another user's ID. Do not assign a number based solely on a support request or to an existing verified account.

```sql
UPDATE users SET mobile = '<ten digits>'
WHERE id = <confirmed user ID> AND mobile IS NULL AND mobile_verified_at IS NULL
RETURNING id;
```

The older shared database schema requires values in legacy credential columns. On enrollment Folio replaces those values with a random non-address and an empty, unusable hash. Old credentials for users awaiting enrollment are never accepted by this API. Coordinate both Workers before enrollment because the previous application cannot sign in a linked user.

## WhatsApp and SMS setup and deployment

The API uses [Fast2SMS Smart OTP](https://docs.fast2sms.com/reference/send-otp). Set up separate [WhatsApp](https://www.fast2sms.com/whatsapp-otp-api) and [SMS](https://www.fast2sms.com/otp-sms) templates for a single six-digit code with a five-minute expiry. Folio generates and verifies the code. Each request uses one template. Provider-side fallback can incur another charge. Leave it off if users should control delivery.

1. Run `npm run local:init`. Fill the provider settings in the private `apps/api/.env` and restart the Worker.

   | Setting                    | Purpose                                                        |
   | -------------------------- | -------------------------------------------------------------- |
   | `FAST2SMS_API_KEY`         | API key for the Fast2SMS account                               |
   | `FAST2SMS_WHATSAPP_OTP_ID` | Smart OTP ID for the approved WhatsApp authentication template |
   | `FAST2SMS_OTP_ID`          | Smart OTP ID for the SMS template                              |

   Set either template ID or both. With both configured, WhatsApp is selected first and users can choose SMS. Codes and send limits are shared across the two channels for each phone number. When all three fields are empty, localhost prints a temporary code in the API terminal. Reserve `OTP_MODE=test` for disposable loopback tests. Production ignores this mode.

2. From a trusted machine signed into Wrangler, run `npm run otp:publish:smart`. It sends only nonempty provider settings to the `folio-finance-smart-api` Worker as Cloudflare secrets. A blank field leaves any existing remote secret in place. To disable a previously configured channel, remove its template secret from the Worker separately. Keep each Worker's existing `SESSION_SECRET` private. Configure the main Worker independently. Only a brand-new production database needs `FOLIO_OWNER_MOBILE` for initial registration. Never include these values in Vite, a commit or an APK.
3. Follow the [Smart release steps](#smart-branch-deployment) to back up and migrate shared D1 and publish. Verify actual delivery with a controlled number before inviting users. Link the existing owner on a signed-in device or arrange an account reservation before signing into a new hostname. A code only works on the site that requested it.

## What you can do

**Overview**, **Budgets** and **Monthly** reports share the selected month as you move between pages. Use the arrows to step through months, or open the month picker to change the year and choose a month. With the keyboard, use the arrow keys to move, Enter to select and Escape to close. **This month** returns to the current month. If loading fails, the previous month stays visible and you can select **Try again**.

- **Overview:** select a month; see net worth, income, expenses, savings rate, loan outstanding, investment profit and return, and four charts in your workspace currency. Recent activity and goal progress sit alongside the summaries.
- **Mobile Quick add** opens from the **+** in the bottom navigation. Choose a transaction type, then tap a suggested amount or use the keypad. Tap an account and a category or transfer destination to advance. Recent choices appear first, and Folio skips the account step when only one account qualifies. Review the details, change the date or add a note and tags before tapping **Add transaction**. Tap any choice on the review screen to change it. **Full form** on the amount screen opens the desktop-style form with your draft.
- **Transactions:** quick add income/expense/transfers; edit and delete; search notes, tags, or category; filter by dates, account, category, and type; paginate and export CSV. Click a transaction's note or **View details** to see its full note, tags, date, type, amount, currency, accounts, category, creation time, and transaction ID. Linked loan payments include principal and interest with a link to manage the loan. The multiline Note field keeps longer transaction descriptions. Account and category fields support typing to search and keyboard selection. Their **+** buttons open the matching creation form in a separate browser tab; refresh appears inside the active search field and reloads choices without losing focus, search text, or the draft. New categories default to the selected income/expense type. Transfers update tracked account balances and stay outside income and expense totals.
- **Accounts:** bank/current, savings, cash, investment cash, credit card, and loan; opening balances; edit, archive, restore. Open an account name or its view icon for the account details page, including current/opening balances, account information, income/expense totals, transfers received/sent, and linked savings goals. Its transaction history includes both transfer directions, with amounts and before/after balances from that account's perspective, search, date/category/type filters, pagination, CSV export, and transaction actions. New transactions default to that account. Accounts inherit the currency selected in Settings. Referenced accounts cannot be deleted. Archived accounts retain their history and balances.
- **Loans** group EMI plans by lender, with optional rates and terms, financed fees, prior repayments, forecasts and manual splits. A database trigger checks the available principal and automatic interest during payment entry.
- **Investments:** stocks, funds, deposits, gold, crypto, and other assets; optional units; multiple buys/top-ups and sales/withdrawals; manual valuations with retained history, profit, return, XIRR, and a chart.
- **Goals:** target amount/date, a linked savings account or dated manual contributions, progress and monthly saving estimate. Contributions have removable history.
- **Budgets:** one monthly limit per expense category, progress, remaining allowance, and over-budget indicators.
- **Reports** show income, expenses, net savings, category breakdowns and CSV exports for the selected period. The monthly cash flow chart covers the twelve months ending in the selected month. **Yearly** shows January through December of the chosen year. Switching back to **Monthly** restores the workspace month.
- **Settings** lets you choose a theme and workspace currency, manage private categories, back up your data as JSON and import CSV files. You can archive or restore categories with history. Categories referenced by transactions or budgets cannot be deleted.

On desktop, **Quick add** floats in the bottom-right corner of every workspace page as you scroll. On mobile, use **+** in the bottom navigation. The mobile transaction list groups each entry with its amount, balances and actions. Tap **Filters** to narrow the list or **Clear filters** to reset the filters while keeping your search. Controls have labels and dialogs support keyboard navigation. There are no external fonts or image dependencies.

## Money, dates, and accounting decisions

- API and database amounts are **integer minor units**. `10000` means ₹100.00 in INR. Currency text is parsed with string operations and `BigInt`; currency decimals are never multiplied as floating-point numbers. The maximum individual amount is 1,000,000,000,000 minor units. Rate fields use integer basis points (850 = 8.50% annually). Units use decimal strings.
- `Intl.NumberFormat('en-IN', {style:'currency', currency})` handles display. Floating-point arithmetic is used only for dimensionless percentages, chart coordinates, and the XIRR numerical solver, not stored monetary amounts or loan allocation.
- Tracked account balances include opening balances, income, refunds and incoming transfers, less expenses, cash losses and outgoing transfers. It is unit tested. Loan debt equals the financed amount less prior principal paid and subsequent principal payments.
- Transaction rows and details show before and after balances for tracked accounts. Flexible cash returns null balances even for past entries. Transfers show the sending account first and the receiving account below it in the table, with explicit from/to balances in details. The API derives balances from opening balances and workspace history in one pass after sorting by transaction date, creation time, and ID for identical timestamps; filtering and pagination happen afterward. Backdated entries, edits, deletions, imports, and opening-balance changes recalculate later balances. Future-dated rows remain visible for correction, show **Future date · excluded**, and have `null` derived balances (displayed as a dash). They do not affect current account balances, account statistics, Overview, or reports. Derived balance fields are excluded from stored records and JSON backups.
- Net-worth history treats an opening balance as effective on account creation or the first backdated transaction, whichever is earlier. Card debt starts at the card opening date. A loan starts at the supplied balance date or, when omitted, the loan start date. The combined absolute monetary magnitude is bounded to JavaScript's safe integer range so aggregate sums stay exact.
- Transactions use real calendar `YYYY-MM-DD` dates; metadata uses UTC ISO timestamps. A date-only value is displayed as the same local calendar day. Quick add defaults to the browser's local date. **Expense dates must be today or earlier**, including edits, CSV/JSON imports, and loan repayments that create expenses. The Date field explains future-date errors beside the input. The API derives today from its own clock using the browser's IANA `X-Finance-Timezone` header (UTC when absent), so local midnight is handled consistently. Future savings goals, budgets, and amortization forecasts remain supported. Existing future-dated entries are preserved for correction or deletion and become effective on their recorded calendar date; they are not a bill scheduling or payment service. JSON backups preserve them, but an import containing a future expense is rejected atomically until its date is corrected. Reports CSV exports stop at today; transaction-history CSV exports preserve the displayed history.
- Choose the workspace currency once in **Settings → Currency → Apply currency** (INR initially). The preference is stored per user. Applying it atomically changes all account currency codes, including loans and archived accounts, and updates symbols, charts, reports, budgets, goals and CSV exports. **Amounts remain unchanged:** 100 INR becomes 100 USD when selecting USD; this is a change of currency unit, with no exchange-rate conversion. Supported currencies use two decimal minor units. New accounts and loans inherit this setting. Existing mixed-currency accounts are preserved on upgrade until you explicitly apply the setting; summaries include accounts matching the workspace currency.
- Investment holdings and investment-account cash are **separate assets**. Buy/sell entries track the portfolio and do not automatically move bank cash. Record a corresponding account expense/income yourself when the portfolio movement also changes a tracked cash balance, so the same money is not counted twice. Net invested = buys minus sell proceeds; profit = latest value minus net invested. Return percentage is undefined for a zero/negative net investment. A missing valuation initially has value zero; record a valuation to make totals meaningful.
- XIRR uses dated purchases as negative flows, sales as positive flows, and the final valuation as the terminal positive flow. It uses actual elapsed days / 365, Newton–Raphson and a bracketed bisection fallback. No sign change, a zero-day span, or no solved root returns `null`. Nonconventional flows can have multiple mathematical roots. Cash flows newer than the last valuation are excluded from XIRR and flagged as needing a fresh valuation.
- Amortization uses monthly reducing-balance interest rounded half-up to paise. Automatic EMI splits charge one month of interest on outstanding principal per recorded EMI. Enter the actual split for partial instalments or a different lender calculation. Unknown rates have no projected interest or payoff date. Prepayments reduce principal directly. The first due date defaults to one month after tracking begins. Subsequent dates use the original day where possible. Payments lock the opening balance and original start date. Automatic EMI allocations also lock the rate. You can add missing terms after manual payments without recalculating their splits.
- A linked savings goal follows the entire linked account balance. Manual contributions track progress but do not create extra assets or move account cash. Monthly required saving divides the remaining amount across the rounded-up number of 30.4375-day months left; past-due targets use one month.
- EMI expenses include principal and interest as cash outflow; outstanding debt decreases by principal. Loan creation records a liability and does not automatically record loan proceeds into a bank account. Record any actual disbursal in the account separately.

## Security and offline behavior

- The owner has ID 1. Public registrations receive the user role. The API rejects extra authentication fields, including a client-supplied role. A verified new number receives a single-use registration ticket valid for five minutes.
- Opaque random session tokens are HMAC signed; only SHA-256 token hashes are stored in D1. Production uses a `__Host-` HttpOnly, Secure, SameSite=Strict cookie with no Domain attribute. Local HTTP development deliberately omits Secure. Sessions slide for seven days, refresh at most hourly, and have a hard 30-day maximum. Logout, logout everywhere, expiry and mobile enrollment revoke sessions server-side.
- Six-digit codes expire after five minutes and are consumed atomically. D1 stores keyed digests of codes and tickets. Five incorrect guesses lock the number for 15 minutes, including across resends. Resends require a 60-second wait while a code is pending. In 15 minutes the API allows five sends per number, 20 requests per IP and 60 verification attempts per IP. IP rate-limit keys are derived using HMAC.
- All routes except status, OTP request, OTP verification and registration require a session, including export/import and mutations under `/auth`. Writes require JSON plus `X-Finance-Client: web`; supplied Origins must exactly match `APP_ORIGIN`. Cross-origin access is not enabled.
- API responses and exports use `Cache-Control: no-store`. Static Pages headers provide CSP, nosniff, frame denial, referrer policy, and disabled camera/microphone/geolocation. The Worker provides defensive API headers and production HSTS. There is no request/body/financial-data logger in app code. The local wrapper disables Wrangler telemetry and discards its inspector debug log through a `/dev/null` symlink, because Wrangler can otherwise record D1 responses.
- The service worker precaches only the app shell/assets. It neither caches API responses nor queues financial writes. Already-loaded data remains readable while offline, with a banner and blocked writes. Reloading offline shows the shell and a connect-to-sign-in message; financial records are not persisted in browser storage. Theme preference is the only localStorage entry.
- Production HTTPS is required for Android installation and Secure cookies. After the first online visit, use Chrome's **Install app** action. The manifest includes standalone display, theme/background colors, and 192/512/maskable PNG icons. Updates prompt before reloading.

Signing in depends on control of the linked phone number. Keep your SIM and backups secure. A finance backup cannot change the login number or transfer account ownership.

## Backups and imports

Export JSON from Settings weekly and before major edits. Store several dated copies in a private/encrypted location you control. These files are **unencrypted** and include financial information; sign-in details, sessions, and login-attempt records are excluded.

For a restore drill, import into a separate local workspace first and check totals and representative records. Never reset the only copy of your real data. Database-level backup/restore is independent of the app export, so use D1's native recovery/export facilities as an additional production safeguard.

JSON exports have `{version:1, exported_at, data}`. Import validates all Zod schemas, IDs, references, category types, currency relationships, and loan allocations before committing an **atomic D1 batch**. Replace replaces private financial records, preserving authentication, connections, and shared personal loans; referenced accounts must be retained. Merge overwrites matching ordinary private IDs and retains other records. Private loan histories are append-only: matching events must retain their original terms, and restoring an older backup preserves newer loan events. Shared loan postings are checked against this workspace's immutable server history and cannot be restored onto another workspace/server through this backup. Duplicate names/unique budgets can conflict even when IDs differ; review the error and reconcile records rather than silently dropping them. Imports cannot partially commit. Newly merged bank loan payments must be chronological relative to existing payments.

Backups include `data.currency`. Replace restores that currency; legacy backups without it default to INR. Merge keeps the current workspace currency. Imported accounts adopt the resulting workspace currency, and imported monetary amounts remain unchanged.

Files are limited to 20 MB, with explicit per-table schema bounds (50,000 transactions, 20,000 valuations, 10,000 entries/payments/contributions/budgets, and 2,000 accounts/categories/holdings/goals). Bulk JSON inserts use chunks below D1's 2 MB bound-value limit. These limits apply to each user workspace; larger archives require a deliberate database migration/import process.

CSV import allows up to 500 rows per operation. Map the columns and preview before typing `IMPORT`. Account/category names (case insensitive) or IDs must already exist. Duplicate CSV imports add duplicate rows; they do not merge. Blank `to_account`, `note`, or `tags` mappings are optional. Tags are `|` separated in CSV and comma separated in the entry form. All rows save together or none do.

As you type a tag in the transaction form, it searches `/api/v1/tags` after a 300 ms pause and suggests saved tags in your workspace, including similar spellings. Click a suggestion or use the arrow keys and Enter to reuse it. You can still type a new tag. Saving the form reuses existing capitalization and removes duplicate tags regardless of case or extra spaces; the API also enforces this when autocomplete is skipped.

Tag suggestions read a dedicated dictionary rather than transaction history. Migration `0005_tag_search.sql` backfills existing tags and maintains the dictionary and FTS5 trigram index through transaction insert/update/delete triggers, including imports. Prefix queries use the workspace/key index; queries of at least three characters also use the trigram index for substring and spelling matches, with at most 128 candidates scored for spelling suggestions. The API defaults to eight results, caps requests at 20, and accepts up to 12 `exclude` values for tags already entered. The browser cancels obsolete requests, caches results per user/query for 30 seconds, invalidates the cache after saves, and shows loading/error states. Apply pending local migrations with `npm run db:migrate:local` when updating an existing checkout.

```csv
date,type,amount,account,to_account,category,note,tags
2026-10-01,income,125000.00,Everyday account,,Salary,Monthly salary,work
2026-10-02,expense,845.50,Everyday account,,Food,Groceries,home|essentials
2026-10-03,transfer,5000.00,Everyday account,Rainy day fund,,Monthly savings,
```

Exported CSV quotes/escapes fields and prefixes potentially executable spreadsheet formulas. This protects spreadsheet viewing; use JSON for an exact full-fidelity round trip, especially for notes beginning with `=`, `+`, `-`, or `@`.

## Commands and verification

```sh
npm run lint          # ESLint and Prettier check
npm run typecheck     # API, frontend, shared code, tests/configs
npm test              # finance calculations, crypto, and D1-backed API integration
npm run test:e2e      # isolated local D1 + production preview + Chrome
npm run build         # type check and production web/PWA build
npm run format        # apply consistent formatting
```

E2E runs on ports **5174/8788**, resets only `.local/e2e-d1`, and uses disposable numbers and generated codes. It verifies first-run setup/login, account creation, income/expense/balance, loan schedule/prepayment, investment buy/valuation/return, JSON round trip, CSV mapping, mobile navigation, themes, goals, and offline shell. Chrome runs headlessly with `--no-sandbox` for container compatibility; remove that launch argument on a workstation that supports Chrome's sandbox. Playwright traces/screenshots contain disposable test records and are gitignored.

The production frontend output is `apps/web/dist`, including `manifest.webmanifest`, `sw.js`, Workbox, local icons and bundled assets. Serve that output for PWA verification; development mode deliberately does not install a service worker. For a local production preview while the local API is running:

```sh
npm run build
npm run preview -w apps/web
```

Verified locally on **21 October 2026** with Node 25.9.0, npm 11.12.1 and headless Chrome:

- Local D1 migrations and realistic demo seed completed; the Vite/Worker dev servers returned HTTP 200. Development data retains first-run account setup for you.
- **33 unit/API tests passed**, including a 4,500-transaction backup round trip and concurrent loan-overpayment rollback.
- **7 Playwright tests passed** against the production build, covering all workflows listed above plus budget warnings and monthly/yearly reports.
- ESLint, Prettier, TypeScript and the production build passed. The manifest, service worker, bundled Workbox and all icon sizes were generated.
- `npm audit --omit=dev` reported **zero runtime dependency vulnerabilities**.
- Desktop light and 390 px mobile dark screenshots were visually reviewed; charts rendered and no horizontal page overflow was found. Screenshots are regenerated by E2E in `.local/qa/`.

No real Cloudflare account, production route, remote D1 migration or deployment was used. A physical Android installation and production cookie/routing checks remain owner verification steps after manual deployment.

## Project layout

```text
apps/api/src/           Express 5 app, Worker entry point, authentication, accounting/report logic
apps/api/migrations/    Ordered SQL schema and concurrency guard
apps/api/tests/         Supertest HTTP tests with Miniflare D1 and OTP tests
apps/api/wrangler.toml  Local binding plus clearly marked production placeholders
apps/web/src/           React routes, forms, charts, navigation, offline UI
apps/web/public/        PWA icons, Pages security headers, SPA redirects
packages/shared/src/   Zod contracts, exact money and finance math, unit tests
scripts/               Local-only initialization, database/demo tools, test server
tests/e2e/             Playwright user journeys against the production build
```

The API runs Express 5 through Cloudflare’s `httpServerHandler` adapter with `nodejs_compat` enabled in the Worker and isolated E2E configurations. `apps/api/src/app.ts` creates the Express application; `apps/api/src/index.ts` connects it to the Workers runtime.

## REST API reference

All paths below are under `/api/v1`. JSON errors are `{error:{code,message,details?}}`. POST/PUT inputs reject unknown fields. POST creates, PUT replaces an editable resource, DELETE requires a JSON `{}` body. Created rows include an ID and UTC `created_at`. Responses keep amounts as integer minor units. Lists accept `page` (default 1) and `limit` (default 50, maximum 1000) and return `{data,total,page,limit}`.

| Resource       | Routes                                                                                                                                                                                                                                            |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Auth           | `GET /auth/status`, `POST /auth/otp/request` with `{mobile}`, `POST /auth/otp/verify` with `{mobile,challenge_id,code}`, `POST /auth/register` with `{mobile,ticket,name}` for new users, `POST /auth/logout`, `POST /auth/logout-all`            |
| Profile        | `PUT /profile` with `{name}`, `PUT /profile/onboarding` with `{stage, interests}`, `GET /profile/sessions`, `POST /auth/logout-others`                                                                                                            |
| Smart Activity | `GET /activity/inbox?userId=&currency=`, `PUT /activity/inbox` with the current revision and a change, `POST /activity/approve`                                                                                                                   |
| Accounts       | `GET/POST /accounts`; `GET/PUT/DELETE /accounts/:id`                                                                                                                                                                                              |
| Categories     | `GET/POST /categories`; `PUT/DELETE /categories/:id`                                                                                                                                                                                              |
| Transactions   | `GET/POST /transactions`; `PUT/DELETE /transactions/:id`; filters `from,to,account_id,category_id,type,search`                                                                                                                                    |
| Loans          | `GET/POST /loans`; `GET /loans/:id`, `/loans/:id/schedule`; `POST /loans/:id/payments`; `DELETE /loans/:id/payments/:paymentId`; edit terms through Accounts                                                                                      |
| Investments    | `GET/POST /investments`; `GET/PUT/DELETE /investments/:id`; `GET/POST /investments/:id/entries`, `/investments/:id/valuations`; `DELETE` each detail at `/:childId`                                                                               |
| Goals          | `GET/POST /goals`; `PUT/DELETE /goals/:id`; `GET/POST /goals/:id/contributions`; `DELETE /goals/:id/contributions/:childId`                                                                                                                       |
| Budgets        | `GET/POST /budgets`; `PUT/DELETE /budgets/:id`                                                                                                                                                                                                    |
| Reports        | `GET /overview?month=YYYY-MM&today=YYYY-MM-DD`; `GET /reports?year=YYYY&month=YYYY-MM` (month optional)                                                                                                                                           |
| Portability    | `GET /export`, `/export/transactions.csv`; `POST /import`, `/import/csv`                                                                                                                                                                          |
| Admin          | `GET /admin/users?search=&page=1&limit=20` (administrator only; account metadata and active-session counts)                                                                                                                                       |
| Workspace      | `GET /snapshot` returns the credential-free finance dataset used by the signed-in user                                                                                                                                                            |
| Connections    | `POST /people/search` with `{mobile}`, `GET/POST /connections`, `POST /connections/:id/{accept,reject,cancel,remove,block,unblock}`; `GET /social/activity`                                                                                       |
| Personal loans | `GET/POST /personal-loans`, `GET /personal-loans/:id`, `POST /personal-loans/:id/{accept,reject,cancel,repayments,corrections}`; repayment/correction decisions at `/personal-loans/:id/{repayments,corrections}/:eventId/{accept,reject,cancel}` |

When you omit `month`, `GET /reports?year=YYYY` includes a `history` array with one `{month, income, expense}` entry for each month from January through December. Months without activity have zero totals.

The snapshot and report implementation loads the bounded personal dataset in a D1 batch for consistent calculations. List responses are paginated, but filtering occurs in the Worker. This favors auditable shared arithmetic over high-volume/server-side analytics. Very large datasets may reach Workers free-tier CPU/memory/read quotas before schema limits. There is no paid plan requirement or automatic paid resource creation.

## Cloudflare production deployment

### Automatic deployment from GitHub

[GitHub Actions](https://github.com/GuruRaj0305/fin-man/actions/workflows/ci-cd.yml) validates every push to `main` and pull request targeting `main`. It installs locked dependencies with Node 22, runs lint/format checks, all unit/API tests, the production build, and Chromium end-to-end tests against an isolated local database. Pull requests run without production credentials.

After validation, a push to `main` deploys the verified frontend artifact and matching API source to the existing Cloudflare account. The workflow checks the [SMS configuration](#sms-setup-and-deployment), applies pending D1 migrations, deploys `folio-finance-api`, and deploys the `folio-finance` Pages project on its production `main` branch. It checks the live home page, PWA manifest, service worker, authentication status, and unauthenticated accounts response at **https://fin.gururajhr.in**. It neither signs in nor changes financial records during those checks.

One-time repository settings:

1. Add the GitHub Actions **secret** `CLOUDFLARE_API_TOKEN`. Create a custom Cloudflare API token restricted to account `fc65d3b2976d5bfd2111ba4aa7c38d73`, with **Account Settings: Read**, **Cloudflare Pages: Edit**, **Workers Scripts: Edit**, and **D1: Edit**. Store it through the repository's Actions settings or the hidden prompt from `gh secret set CLOUDFLARE_API_TOKEN --repo GuruRaj0305/fin-man`; never commit it.
2. Add the GitHub Actions **variable** `CLOUDFLARE_ACCOUNT_ID` with value `fc65d3b2976d5bfd2111ba4aa7c38d73`.
3. Configure the two Fast2SMS secrets and keep the existing Cloudflare Worker `SESSION_SECRET` in Cloudflare's secret store. CI does not need its value, and ordinary Worker deployments preserve it.

Production deployments use the GitHub `production` environment and run one at a time without cancelling an active migration/deployment. An older run skips deployment if a newer `main` commit exists when its deployment starts. The workflow can also be started from **Actions → CI and production deployment → Run workflow**, choosing `main`.

Schema, API, and frontend changes are applied sequentially. Use additive, backward-compatible migrations that work with the running API and older cached clients; a later deployment failure leaves earlier steps applied. Investigate failed runs in Actions, fix the cause, and rerun or push the correction. Browser-failure reports contain only disposable local test data and expire after seven days; production database exports are never uploaded as workflow artifacts.

Run the same anonymous production checks manually with `npm run smoke:production`. See [Cloudflare's CI authentication guide](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/) and [Pages Direct Upload CI guide](https://developers.cloudflare.com/pages/how-to/use-direct-upload-with-continuous-integration/) for credential setup.

### Deployment architecture and history

This app retains its Pages frontend and separate Express 5 API Worker. The Pages Function at `functions/api/[[path]].ts` forwards `/api/*` to the `API` service binding, preserving the public URL, Origin, session cookies and security headers. Static assets and the PWA shell remain on Pages. No separate API hostname or Worker route is needed.

Deployment completed on **21 October 2026**:

- Stable URL: **https://folio-finance.pages.dev**.
- Immutable deployment URL: **https://89685418.folio-finance.pages.dev**; Cloudflare reports production deployment status **success**.
- API Worker version: **398a80a8-596a-4460-b6ac-b5b980303895**. The Worker is reached through the Pages service binding, with `workers_dev=false`.
- Created resources: the `folio-finance` D1 database, `folio-finance-api` Worker with its independently generated `SESSION_SECRET`, and `folio-finance` Pages project. The preflight confirmed these names did not already exist. No existing unrelated Cloudflare resource was overwritten.
- Both SQL migrations applied remotely. A read-only `sqlite_master` query confirmed all application tables. No demo or reset script ran remotely.
- Production build, TypeScript, ESLint and Prettier passed; **35 unit/API/proxy tests passed**.
- Anonymous curl smoke checks: `/`, `/manifest.webmanifest`, `/sw.js`, and `/api/v1/auth/status` returned **200**; `/api/v1/accounts` returned **401** with the expected JSON error. The manifest is standalone and the service worker includes its precache.
- First-run status remained `needs_setup=true`, `authenticated=false`. No production account or session was created.
- `fin.gururajhr.in` is registered as a Pages custom domain. After redeployment, Cloudflare reports **pending** validation and verification with **CNAME record not set**. The logged-in account still does not list a `gururajhr.in` zone; no DNS records were changed. Follow the custom-domain instructions below. Password setup and browser writes are configured for **https://fin.gururajhr.in**.
- The custom-domain update preserved the existing production origin, host-only Secure/HttpOnly/SameSite=Strict cookies, and relative API path. TypeScript and the production/PWA build passed again, and both the API Worker and Pages frontend were redeployed successfully.

The D1 placeholder was replaced in the single existing binding, following the repository's documented convention. No commit was created. Production secret values and authentication tokens were neither printed nor written to project files.

- API Worker: **folio-finance-api**, configured in `apps/api/wrangler.toml`.
- D1 database: **folio-finance**, bound as **DB**. The original placeholder in the single existing binding has been replaced with the actual production resource identifier, following this README's original replacement convention. The identifier is not a secret; no credentials belong in the configuration.
- Pages project: **folio-finance**, configured in `apps/web/wrangler.toml`, output `apps/web/dist`, production branch **main**.
- Production origin: **https://fin.gururajhr.in**, with `ENVIRONMENT=production`. The frontend API base remains the relative path **/api/v1**. Session cookies are `__Host-folio_session`, Secure, HttpOnly, SameSite=Strict, Path `/`, with no Domain.
- Mobile sign-in requires **SESSION_SECRET**, **FAST2SMS_API_KEY** and at least one of **FAST2SMS_WHATSAPP_OTP_ID** or **FAST2SMS_OTP_ID**. See [WhatsApp and SMS setup and deployment](#whatsapp-and-sms-setup-and-deployment) for first-run configuration.
- Future Pages preview branches intentionally have **no API service binding**, so they cannot use production financial records. Configure an isolated staging API before enabling preview functionality.

Local development continues to use `apps/api/.env` and `--local`. Updating the D1 resource ID changes the local binding identity; retain a backup of any existing local records before changing local database configuration. The production migration process never uploads the local demo database.

After verifying the intended account with `npx wrangler whoami`, production maintenance commands are:

```sh
# Repository root: build and verify first.
npm run build
npm run lint
npm test

# API directory: schema migration and API deployment.
cd apps/api
npx wrangler d1 migrations apply DB --remote
npx wrangler deploy

# Web directory: deploy only the compiled output, with the API service binding.
cd ../web
npx wrangler pages deploy dist --project-name folio-finance --branch main
```

Never run `db:seed:local`, `db:reset:local`, or demo SQL against a remote database. The migrations include only schema, indexes, a loan-payment guard, and the required default categories. They do not link any mobile numbers.

### Finish fin.gururajhr.in DNS validation

The hostname has already been registered with the `folio-finance` Pages project through Cloudflare's Pages custom-domain API. A Workers `custom_domain` route is intentionally absent: this repository serves its frontend through Pages and uses the API Worker only through a service binding. The logged-in account does not list the DNS zone, and Cloudflare reports **CNAME record not set**. DNS has not been changed.

1. In Cloudflare, open **Workers & Pages → folio-finance → Custom domains → fin.gururajhr.in** and review its DNS instructions. Do not register the hostname a second time.
2. Switch to the Cloudflare account that manages the active **gururajhr.in** zone, then open **DNS → Records → Add record**.
3. Add a **CNAME** with name **fin** and target **folio-finance.pages.dev**, unless the Pages dashboard returns a different canonical target. Do not overwrite an existing record without reviewing its purpose. If it conflicts, resolve it yourself before continuing. For external authoritative DNS, add the equivalent record there instead.
4. Wait for the Pages custom domain and its HTTPS certificate to show **Active**, then verify the home page, `/manifest.webmanifest`, `/sw.js`, `/api/v1/auth/status`, and an unauthenticated `/api/v1/accounts` response (401).
5. Open **https://fin.gururajhr.in** and verify the configured owner number for a new installation, or link your existing account.

Because this is a **subdomain** on Pages and `/api/*` uses a service binding, `gururajhr.in` does **not** first have to become an active Cloudflare DNS zone. External DNS with the correct CNAME is supported. An apex Pages domain or the previous optional Worker-route approach would require the corresponding Cloudflare zone setup. See [Cloudflare's custom-domain instructions](https://developers.cloudflare.com/pages/configuration/custom-domains/) and [Pages service bindings](https://developers.cloudflare.com/pages/functions/bindings/).

The `*.pages.dev` deployment can serve the shell and read-only authentication checks, but browser writes intentionally require the configured custom origin. Use **fin.gururajhr.in** for mobile verification and normal use; do not weaken the origin check for a preview URL.

### Remote database backup

Run from `apps/api`, choosing a private filename that does not already exist:

```sh
npx wrangler d1 export DB --remote --output=../../.local/folio-finance-production-backup.sql
```

This exports schema and data, including credential/session tables, into a sensitive SQL backup. Store it privately and outside version control. The app's JSON export remains the credential-free portability format. Neither backup command nor a restore has been run during deployment.
