# Grading LLooM Web

Open the [live LLooM Web app](https://web-production-4fc69726.up.railway.app/) and choose **Continue with Google**. A fresh analysis requires an OpenAI API key with available API credit. Configure it in **API & Model Settings** before starting a run. Review the estimate first. The provider bills the account associated with the key.

## Run the demo

1. Download one CSV from the table below. Start with **Night Market** for a quick walkthrough.
2. Choose **New project**, name it, upload the CSV, and choose **Create Project**.
3. Choose **New Run**. Select `text` for **Text column** and `id` for **Document ID**. Set **Target number of concepts** to **4** and leave the synthesis rounds at **1**.
4. Choose **Next**, review the configuration and estimate, then choose **Start Run**. Wait for the run to complete and choose **View Results**.
5. In the **Concept Matrix**, choose the grouping column listed below. Open a concept to inspect its matching documents. Use **Export CSV** and **Export JSON** to download the whole-run concept summaries.

## Sample datasets

Each CSV contains 24 fictional documents with eight documents per group. The grouping values describe where or when the feedback was collected. Themes overlap across groups, so the matrix can show both common patterns and group-specific differences. Concept names, counts, and matches can vary by model and run.

| Dataset | Group by | Patterns to look for |
| --- | --- | --- |
| [Night Market](../examples/grading/night-market.csv) | `arrival_window` | Arrival and transport, crowding, accessibility, and food availability |
| [Robot Couriers](../examples/grading/robot-couriers.csv) | `delivery_site` | Pickup access, tracking, weather, and support |
| [Repair Café](../examples/grading/repair-cafe.csv) | `repair_station` | Learning, queues, spare parts, and repair outcomes |
| [Night Sky Park](../examples/grading/night-sky-park.csv) | `viewing_site` | Lighting, weather, accessible viewing, and guidance |
| [Food Rescue](../examples/grading/food-rescue.csv) | `shift` | Pickup coordination, cold storage, labeling, and routing |

For local setup, see the [web README](README.md). For automated checks and mocked browser workflows, see the [testing guide](../internal_docs/testing.md).
