# P0 field validation — not yet executed

Use real bottles and ordinary scales. Generated images and mocked provider responses cannot establish recognition accuracy.

1. Configure services, apply the migration, create users and add the actual pilot SKUs. Include at least 20 SKUs, nearly identical labels and 750 mL/1 L pairs, and unknown products.
2. Use 3 scales, iPhone and Android, and 3 operators. Record independent ground truth: exact SKU/size and displayed mass/unit. Do not infer the correct answer from the model output.
3. Capture 300+ photos across clear labels, dim lighting, glare, motion blur, label occlusion, display occlusion and different scales. Include net/tare indicators, kg, mass oz, fluid-oz mode, partially hidden digits and two bottles in frame. Never deliberately consume alcohol for this test.
4. Reserve a held-out set before tuning thresholds/prompts. Record each trial in `capture-log.csv`, including failed/abstained readings and complete capture-to-next-ready time, not just provider latency. P0 confirmation is intentionally required.
5. Calculate exact SKU+size accuracy; display transcription within the scale's resolution; joint accuracy; confident false acceptance; retakes; manual corrections; p50/p95 full-cycle time. Break down by phone, scale and condition. A severe-failure condition must not be hidden by a good overall average.
6. Provisional gate: >=99% joint accuracy on confidently accepted held-out readings, no silently wrong size/unit, median <=5 seconds and p95 <=8 seconds under pilot conditions. Expand the sample before claiming a rare failure rate from zero observed errors. Confirmation and abstention rates also determine practical usefulness.
7. If failed: document failing photos, investigate framing/lighting/provider, and rerun held-out evaluation before P1. If 3–5 seconds cannot be met, report actual speed and decide whether a slower workflow is usable; do not silently relax the target.

## Hosted integration checks before a bar uses it

* Create two separate organizations and owner/manager/staff accounts.
* Try cross-tenant catalog IDs, area IDs, attempt IDs, signed-photo requests and direct database writes with each user's JWT.
* Confirm staff cannot add products, mutate audit logs, change membership or read manager-only data.
* Revoke membership between photo capture and save; save must fail.
* Confirm storage bucket is private, unsigned photo access fails and expired signed URLs fail.
* Repeatedly tap save and retry interrupted requests; one measurement and one audit record must result.
* Simulate provider refusal, timeout, malformed output, expired session and network loss. A pending/failed draft is never displayed as saved.
* Verify iPhone Safari and Android Chrome camera permission denial, rear camera, orientation, retake and save-next behavior. Verify 200% text zoom, keyboard access and readable controls in the bar.

Preserve results with model ID, prompt/schema version, network, device and date. P1 remains gated until the results are reviewed.
