# Champions League & Europa League 2026-27 · Στατιστικά

Στατική σελίδα (GitHub Pages) με στατιστικά Champions League και Europa League από το Sportmonks API v3.
Ένα GitHub Action τραβάει τα δεδομένα κάθε μέρα στις 04:00 UTC (06:00 ώρα Ελλάδας τον χειμώνα) και τα γράφει στα `data/ucl.json` και `data/uel.json`. Η σελίδα (`index.html`) τα διαβάζει, με επιλογή διοργάνωσης πάνω πάνω.

## Ρύθμιση (μία φορά)

1. **Κλειδί API**: Settings → Secrets and variables → Actions → New repository secret
   Όνομα: `SPORTMONKS_TOKEN`, τιμή: το κλειδί του Sportmonks.
2. **GitHub Pages**: Settings → Pages → Source: **GitHub Actions**.
3. **Πρώτη ενημέρωση**: Actions → «Ενημέρωση δεδομένων & δημοσίευση» → Run workflow.

Η σελίδα θα είναι στο `https://stats-chr-bundesliga.github.io/Champions-League-Europa-League-Stats/`.

## Τι περιέχει

- Επόμενοι αγώνες με μέσους όρους των δύο ομάδων και του διαιτητή
- Στατιστικά ομάδων (υπέρ / κατά / σύνολο, εντός / εκτός): γκολ, ασίστ, σουτ, σουτ στο τέρμα, κόρνερ, τάκλιν, goal kicks, ελεύθερα, πλάγια, φάουλ, οφσάιντ, πάσες, κάρτες
- Over/Under ανά γραμμή για γκολ, κόρνερ, κάρτες, σουτ, φάουλ, οφσάιντ, και BTTS, clean sheets
- Διαιτητές: κάρτες, φάουλ, πέναλτι, over κάρτες, γκολ, κόρνερ
- Παίκτες: σκόρερ, ασίστ, κάρτες
- Βαθμολογία league phase και αποτελέσματα με στατιστικά ανά αγώνα

## Ρυθμίσεις (προαιρετικά, ως μεταβλητές περιβάλλοντος στο workflow)

- `SEASON_NAME` (προεπιλογή `2026/2027`)

Οι διοργανώσεις ορίζονται στο `COMPS` του `scripts/fetch.mjs` (Sportmonks league id 2 = Champions League, 5 = Europa League).
Το πλάνο του Sportmonks πρέπει να τις περιλαμβάνει. Αν αποτύχει η μία, η άλλη ενημερώνεται κανονικά.
