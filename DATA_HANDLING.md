# Data handling and operations review

This document records the agreed behavior for interpreting `data/service-usage.json` and reporting inconsistencies on the dashboard. It extends the implementation scope recorded in `BRIEF.md`; it does not amend that transcription. No application behavior is implemented by this document.

## Source data and derived representation

- Keep the original JSON unchanged, including incorrect values, duplicates, and ordering.
- Apply corrections, exclusions, and calendar enrichment to a derived representation used by the dashboard and its metrics.
- Keep the original record and effective record available for inspection. Never overwrite the original value with a corrected value.
- Preserve source identity separately from effective date, service, and region so a correction cannot change which record an action targets. For this fixed input, a source revision identifier and original array index can identify a record; retain its original date/service/region for readability.
- Keep correction details and user-action history in UI memory for the current page session only. Record user actions with actor **local operator**, time, reason, affected records, and before/after state. Filtering or reprocessing the same source within that session must not silently reset decisions; a page reload deliberately resets them.
- Treat the current dataset as the only available evidence, not as an authoritative price list or service contract. In a real system, prefer documented pricing, service ownership, metric definitions, and approved reference data.

## Dataset-derived pricing reference

### Selecting reference records

Start with records that have no detected problems in the fields needed for pricing: a valid date, a recognized unambiguous service and region, positive integer requests, and a finite positive numeric cost. These are provisionally eligible reference records, not independently proven ground truth.

For this source revision:

1. Keep one copy of the identical October 12 `payments-api` record; omit the additional copy from calibration.
2. Exclude the October 9 negative-cost `search` record from calibration.
3. Exclude the October 19 `Payments-API` record from calibration, before and after its inferred relabeling, so the correction is not used to justify itself.
4. Retain records with missing `p95_ms` when their pricing fields are otherwise eligible. Missing latency does not invalidate an independently usable cost/request observation.

This produces 238 reference records from 241 original records. Services are calibrated separately. Do not combine service prices, and do not silently merge case variants before resolving their identity.

### Base price and margin of error

For each eligible record, calculate its unit price:

`unit_price = cost_usd / requests × 1,000`

The provisional base price for a service is the median of its eligible unit prices, in USD per 1,000 requests. The median limits the influence of isolated extreme values, but it cannot establish correct pricing if much of the reference data is wrong.

| Service | Reference records | Base USD / 1,000 requests | Observed minimum | Observed maximum | Largest deviation from base |
| --- | ---: | ---: | ---: | ---: | ---: |
| auth-api | 30 | 0.229857 | 0.216619 | 0.239037 | 5.759% |
| payments-api | 30 | 0.993685 | 0.932261 | 1.020973 | 6.181% |
| search | 29 | 0.496615 | 0.475281 | 0.524639 | 5.643% |
| notifications | 30 | 0.087953 | 0.085356 | 0.091451 | 3.977% |
| reports | 30 | 4.564937 | 4.329869 | 4.716997 | 5.149% |
| media-resize | 30 | 1.378966 | 1.315247 | 1.443982 | 4.715% |
| web-gateway | 29 | 0.242024 | 0.230001 | 0.252611 | 4.968% |
| ledger | 30 | 0.879038 | 0.843040 | 0.927192 | 5.478% |

Use a **±10% relative tolerance** around each service's base price, with inclusive boundaries. The largest reference deviation is 6.181%; 10% is a provisional policy choice that gives headroom beyond that observed variation. It is not a confidence interval or a contractual pricing rule.

`expected_cost = requests / 1,000 × base_price`

`allowed_cost_range = [expected_cost × 0.90, expected_cost × 1.10]`

Equivalent unit-price comparisons are acceptable when requests are positive. Use unrounded reference medians in calculations; the table is rounded for display. Allow half a cent at each cost boundary for two-decimal source rounding. Format money only after calculations.

Compare every record with usable pricing fields against its service's reference. Passing the price check establishes consistency with this dataset, not overall record validity. Shape, sign, identity, duplicates, and metric constraints remain separate checks. Zero-request records need a separate diagnostic because unit price is undefined; do not divide by zero or apply this reference to them.

A price outside the band creates an issue. Do not replace it with the base-price estimate: the dataset does not reveal the exact intended value. Unknown services or regions without a reference produce an insufficient-reference issue rather than borrowing another service's price. Each current service appears in one region; future multi-region pricing requires explicit calibration rather than assuming region independence.

Version the reference together with its eligible source records, derivation, and tolerance. Freeze it for this source revision: dashboard filters, exclusions, acknowledgements, and corrections must not recalculate the reference. Recalibration is an explicit, reviewable change. With more reliable production data, replace these inferred references with authoritative ones.

## Detection and inferred corrections

Run structural and identity checks before pricing and aggregation. Report all applicable findings without treating one passing check as proof that the whole record is valid. Detection rules produce a shared issue format; new rules can be added without designing a separate reporting flow.

| Rule | Detection | Derived behavior |
| --- | --- | --- |
| Invalid source or record | JSON cannot be parsed, the root is not an array, a record is not an object, required fields are absent, dates are invalid, identifiers are empty, or numeric fields have invalid types or nonfinite values. | Report the affected scope and reason. Do not coerce numeric strings, guess dates, or generate zero-valued records. A source-level failure prevents metrics and must be visible. |
| Invalid counts or latency | Requests/errors are negative or noninteger, errors exceed requests, or a present latency is nonnumeric or nonpositive. | Report affected fields and dependencies; omit invalid fields from dependent metrics. A positive value that is merely unusually high is not invalid. |
| Missing latency | `p95_ms` is null or absent. | Display unavailable latency and omit that observation from latency summaries. Keep independently valid requests, errors, and cost. |
| Exact duplicate | All source fields and values match another record. | Keep the first occurrence in source order as the effective contribution and suppress additional copies. Link all copies in the issue. |
| Conflicting key | Multiple nonidentical records share an effective date/service/region key. | Report the conflict; do not sum, pick the last row, or discard a conflicting record arbitrarily. Keep conflicting contributions out of affected metrics until resolved. |
| Service identity inconsistency | A label is unrecognized or differs in case, or normalization would create a conflicting key. | Compare price and available traffic/error/latency evidence with recognized services and missing coverage. A case change alone does not establish identity. Apply only a documented supported inference; otherwise leave unresolved. |
| Negative cost | Cost is below zero. | Flag it independently of price. For this dataset, an inferred sign correction is allowed when its magnitude fits the confirmed service's price band and there is no unresolved identity conflict. Otherwise leave it unresolved. Revisit this rule if legitimate credits are introduced. |
| Unit-price anomaly | Positive cost falls outside the service's allowed cost range. | Report actual cost, requests, unit price, reference price, allowed range, and deviation. Do not automatically reprice the record. |
| Missing expected coverage | A recognized service/date combination is absent from the expected eight-service, October 1–30 coverage after supported corrections. | Report the gap and affected metrics. Missing observations are not zero usage. Do not fabricate a replacement. |
| Unordered input | Source dates move backward. | Sort the derived view by date and a deterministic record tie-breaker. Report the ordering issue; do not change dates to match source positions. |

The rule list covers known inconsistency classes, not every possible future inconsistency. An unexpected inconsistency can use the same reporting format without an automatic correction. Operational changes such as rising errors or latency are insights, not automatically invalid data.

### Accepted sign-error inference

- Affected record: `search`, `ap-southeast-1`, **Friday, 2026-10-09**.
- Original cost: **-130.28 USD**. Effective cost: **+130.28 USD**.
- Evidence: the magnitude is approximately **0.4758 USD per 1,000 requests**, within ±10% of search's **0.496615** reference. The other eligible search records have positive costs and a narrow unit-price band.
- Diagnosis: inferred sign error, accepted for the dashboard representation. This does not prove that credits are impossible in a different source.
- Metric impact: compared with using the original negative value, the correction increases included spend by **260.56 USD**. Requests, errors, latency, service, region, and date are unchanged.
- Initial state: correction applied; awaiting acknowledgement.

### Accepted service-label inference

- Affected record: original service `Payments-API`, `ap-south-1`, **Monday, 2026-10-19**, with 588,035 requests, 737 errors, 46 ms p95, and 147.03 USD cost.
- Original service: **Payments-API**. Effective service: **web-gateway**.
- Evidence: its **0.2500 USD per 1,000 requests** fits gateway's ±10% reference band and falls well outside payments' band. Its requests, error rate (approximately 0.125%), and latency also fit gateway's observed ranges. Gateway is missing on this date, and a separate ordinary `payments-api` record already exists.
- Diagnosis: inferred mislabeled gateway record, accepted for the dashboard representation. Do not turn this into an unconditional `Payments-API` to `web-gateway` alias.
- Reusable decision rule: only infer another service when a unique missing service/date/region candidate fits the price band, available supporting measurements agree with that candidate's reference observations, and the correction creates no key conflict. Otherwise report ambiguity without relabeling. Missing coverage alone is insufficient evidence.
- Metric impact: assign this record's contributions to gateway. Do not merge it into payments or discard either record. Across-all-service totals remain unchanged when both original records would otherwise have been included.
- Initial state: correction applied; awaiting acknowledgement.

### Other findings in the current file

- **Monday, 2026-10-12:** an exact `payments-api` duplicate. Suppress one copy in the derived view and report the suppressed contribution: 92,895 requests, 280 errors, and 92.04 USD. The daily p95 remains 167 ms from the retained observation.
- **Monday, 2026-10-05:** `media-resize` has missing latency.
- **Thursday, 2026-10-15:** `auth-api` has missing latency.
- **Sunday, 2026-10-25:** the `ledger` record appears after some Monday, October 26 records. Derive its calendar information from October 25 and sort it accordingly.
- **October 21–30:** search's worsening errors and latency are a reliability signal. Make it visible through per-service daily trends, with records in date order and error rate and daily p95 shown together in the daily table. Do not exclude them for being high, repair them toward earlier averages, or use the price tolerance as a latency/error threshold. Automatic diagnoses and alerts are outside the current scope.

After the accepted corrections and duplicate suppression, the default view has 240 contributing service/day records and complete eight-service coverage over 30 dates. Two latency observations remain unavailable. Pricing calibration still uses only the 238 reference records described above.

## Generic issue reporting

Each issue should expose the following information, as applicable:

- Stable issue identity, rule identifier/version, source revision, and links to affected source records. Reprocessing the same source and rule should not create duplicate reports.
- Category, severity, and a plain-language description of what was observed and why it matters. Distinguish missing data, invalid data, inferred corrections, and operational insights.
- Observation date in ISO form, weekday name, weekend status, original/effective service, and region. Show multiple affected dates or their range for multi-record issues.
- Detection time and user-action times separately from the observation date. The source has daily observations, so an exact incident time is unknown.
- Original values, effective values, affected fields, correction applied (if any), evidence, reference version, and limitations of the inference.
- Metric impact and current eligibility, including what was excluded, which metrics lost coverage, and why. Show impacts in the current filter context and disclose broader action scope.
- Independent correction state, review state, entry-exclusion state, and applicable date-exclusion state, plus action history for the current page session only.

The lead should be able to scan issues by date, severity, service, and review status, then open a detail view to inspect evidence and take action. Keep an issue visible in the current session's review history even when its records are excluded from metrics. Show source-level issues even when no record or date can be extracted.

Do not equate acknowledgement with validity, low severity with safe inclusion, or exclusion with resolution.

## Lead actions and state semantics

All actions below affect UI memory only. References to recording actions or preserving history mean history within the current page session, not durable storage.

| Action | Values and correction state | Metric behavior | Review behavior |
| --- | --- | --- | --- |
| Acknowledge fix | Retain the effective correction. | No eligibility change; other unresolved issues or exclusions still apply. | Record who acknowledged the current correction and when. A changed correction needs a new review. |
| Undo fix | Restore the original value or original duplicate contribution in the derived record. Preserve correction history. | Mark the affected entry unresolved and exclude it from all metrics. Undo must not silently reintroduce known invalid data. For duplicate suppression, the retained valid copy continues contributing. | Record the undo and return the issue to an unresolved review state. |
| Reapply fix | Restore the recorded correction after an undo, preserving history. | Remove only the hold caused by that undo if revalidation succeeds. Other invalidities and explicit exclusions still apply. | Return the correction to awaiting acknowledgement. |
| Exclude entry | Preserve original and effective values; set an explicit entry exclusion with a reason. | Omit that entire source entry's effective contribution from every metric, across filters. | Record the action; keep the issue and exclusion inspectable. |
| Exclude entire date | Preserve all records; set an explicit calendar-date exclusion with a reason. | Exclude that date across **all services and regions**, including services hidden by current filters. | Show the global scope and affected coverage before applying the action; record it in history. |
| Restore entry or date | Remove only the chosen explicit exclusion. | Revalidate eligibility. Do not clear other entry exclusions, unresolved holds, date exclusions, or field-level invalidity. | Record the restoration without erasing prior decisions. |

For issues without a correction, offer acknowledgement of the issue rather than a misleading "acknowledge fix" action. Acknowledgement records awareness; it cannot make invalid fields eligible. Disable inapplicable actions with a reason. A source-level issue without extractable records or dates cannot offer entry/date actions.

Keep correction, review, and exclusion states separate so actions compose predictably. Date exclusions take precedence over entry inclusion; restoring a date cannot restore individually excluded entries. Undoing a correction while its date is excluded still leaves an unresolved hold when that date is restored. An exclusion from an issue affecting several records must identify the specific entry or date being excluded.

## Session lifecycle and read-only API

- Deliver a locally run, single-reviewer application suitable for submission through a public repository. Record the reviewer as **local operator**; authenticated identities and shared review sessions are outside the current scope.
- Keep the API read-only. It supplies source-derived records, initial correction and issue details, and pricing-reference information. It does not accept, store, or apply the lead's actions.
- Hold acknowledgements, correction undo/reapply choices, unresolved holds caused by undo, explicit entry/date exclusions, and user-action history only in UI memory. Do not use an action journal, database, filesystem writes, browser storage, cookies, or URL state to persist these decisions.
- Compute the displayed values, metric eligibility, coverage, and totals from the baseline plus the current UI decisions using tested data-handling functions. A lead action must not send a mutation request or change server-side state.
- On initial load or page reload, derive the initial state from the unchanged source: apply the supported sign and service-label corrections, suppress the duplicate copy, report unresolved source problems, and mark corrections as awaiting acknowledgement. Start with no user-action history or user-applied exclusions. Reloading after an undo must therefore reapply the initial supported correction.
- Preserve decisions while changing filters or reprocessing the same source during the current page session. A full page reload discards them; a newly opened page starts independently. Do not synchronize decisions between tabs.
- Clearly tell the lead that actions apply only to the current page session and that reloading resets them. The session history supports inspection during that session; it is not a durable audit trail.
- Keep source and rule identities stable so the same input produces the same baseline issues and corrections after reload. Rebuilding that baseline must not calibrate prices from UI-modified or excluded values.

## Calendar enrichment and filtering

- Parse strict, real `YYYY-MM-DD` dates as calendar dates. Derive weekday name and number from the date itself, using Monday = 1 through Sunday = 7.
- Define Saturday and Sunday as weekends for this dashboard. The source provides no regional working-calendar exceptions.
- Do not apply timezone conversion to date-only values or let a browser's timezone shift the displayed day. Display detection/action timestamps separately with their timezone.
- Include the date, weekday, and weekend classification in the derived records and make them visible with daily metrics and issue details.
- Support all days, weekdays only, and weekends only. Combine this filter with service selection and any future date-range filter.
- An invalid date has no derived weekday and cannot enter date-based metrics. Keep its issue visible rather than hiding it through a date filter.
- Acknowledgements and exclusions apply independently of whichever filters were active when the action was taken.

## Metric integrity and coverage

- Aggregate only eligible effective contributions after validation, supported corrections, duplicate suppression, explicit exclusions, and selected filters.
- Use `sum(errors) / sum(requests)` for aggregate error rate, using the same eligible records for numerator and denominator. If requests or errors are invalid, omit that row from both sides of this ratio; do not pair partial populations.
- Sum independently valid costs for spend, and expose missing or excluded cost coverage. An invalid cost alone need not discard independently valid traffic metrics unless the whole entry is explicitly excluded or held after undo.
- Do not reconstruct a period-wide p95 from daily p95 values. Show daily values, or label any summary accurately, such as "mean of available daily p95 values."
- Unresolved identity conflicts exclude the affected contributions from metrics until resolved, because service attribution and duplication are uncertain.
- Disclose included observations, missing fields, suppressed duplicates, unresolved entries, and excluded entries/dates. Corrected entries are included when otherwise eligible and remain identifiable as corrected.
- Distinguish source gaps from intentional exclusions. Never fill either with zero or silently shorten the displayed period to conceal missing data.
- Excluding dates reduces the denominator for daily averages; disclose the number of included dates and coverage. Show unavailable rather than zero for an empty selection or a zero-denominator rate.
- Keep observed service ranges and weekend patterns as diagnostic evidence. They are not production SLAs, hard validity bounds, or proof of a precise data-generation formula.

## Verification expectations for implementation

When application code is authorized, verify the pricing-reference counts and medians, inclusive tolerance and rounding boundaries, both documented corrections, unchanged source records, duplicate suppression, missing latency, and chronological sorting. Include cases where a negative amount does not fit a price band and where identity evidence is ambiguous; these must report an issue without inventing a correction.

Verify weekday/weekend derivation independently of machine timezone, every action's effect on metrics and session review history, exclusions across all services, restoration with remaining holds, acknowledgement without validation bypass, and empty/partially covered selections. Also verify that filtering and repeated parsing within the same page session do not recalibrate the price reference or lose the lead's decisions.

Verify that a page reload clears every user decision and action-history entry, restores the source-derived initial corrections and duplicate suppression, removes user-applied exclusions and undo holds, and returns corrections to awaiting acknowledgement. Verify that a new page starts independently, no browser or server persistence is used for decisions, user actions make no mutation requests, and the API remains read-only.

Verify that per-service daily error-rate and p95 trends expose search's October 21–30 deterioration, retain unavailable latency as missing rather than zero, and remain consistent with the active filters and exclusions. No automatic insight engine is required.
