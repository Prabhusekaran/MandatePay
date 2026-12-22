# Proof: the Amplify skill of the AWS Agent Toolkit, installed and used

The competition asks for proof that the Amplify skill was installed in the
AWS Agent Toolkit and used to build the app. This folder holds that proof and
says plainly what happened when.

## Installed

| When | How | Evidence |
| --- | --- | --- |
| 14 December 2026 | The AWS plugin (`aws-core`, which carries the `aws-amplify` skill) was added to the owner's Claude account. The app was built with an AI agent in Claude from that day on | A screenshot of the plugin being added, kept by the owner and available on request. It is not in this repository because it shows a private screen |
| 18 December 2026 | The skill was also installed from the AWS command line on the owner's Mac | [`agent-toolkit-install-2026-12-18.txt`](agent-toolkit-install-2026-12-18.txt): `aws agent-toolkit add-skill --skill-name aws-amplify` and `aws agent-toolkit list-installed-skills`, with their output |

The order matters and is stated as it was: the skill was in use through the
plugin in Claude from 14 December. The command-line install came four days
later, as a second record of the same skill (version 3).

## Used

The agent worked from the skill's reference files. What it took from them is
visible in the repository:

| What was done | Where it shows | From the skill |
| --- | --- | --- |
| App created and first deployed with `aws amplifygen3 create` and `aws amplifygen3 deploy`; settings in `amplify.jsonc` | Commit `bf79694` (14 Dec), `amplify.jsonc` | Setup and deployment references |
| GitHub connected, so that a push to a branch other than `main` deploys the preview environment and `main` deploys production | The deployments after every commit on the `sandbox` branch | Git and environment references |
| Amazon Bedrock connected to the app with `aws amplifygen3 integration connect bedrock`, pinned to one model; the app reads `BEDROCK_REGION` and `BEDROCK_MODEL_ID` and holds no AI key | `lib/agent1/bedrock.ts`, commit `825be83` (18 Dec) | `integration-aws.md` |
| The run key stored as a secret with `aws amplifygen3 var set RUN_KEY --secret`, read only on the server | `app/api/agent1/step/route.ts` | `core-var.md` |
| One request may run 60 seconds at most, so the agent runs one step per request | `lib/agent1/agent.ts` (`stepRun`), `app/run/run-client.tsx` | `troubleshooting-runtime.md` |
| Every public link can call a route that invokes the model, so the route refuses everything without the run key | `app/api/agent1/step/route.ts`, `tests/agent1-route.test.ts` | `integration-aws.md` |
| What the app may reach in AWS, read back from AWS: the Bedrock connection is pinned to one model (Claude Opus 4.6, `eu.anthropic.claude-opus-4-6-v1`, eu-north-1), the S3 connection to the one counter bucket, both connected to the test and live environments only. The live environment runs in scoped mode, so the server code reaches these two and nothing else | [`aws-connections-2026-12-22.json`](aws-connections-2026-12-22.json) | `integration-overview.md`, `integration-aws.md` |

The Bedrock call itself follows the `amazon-bedrock` skill of the same
plugin (Converse API, the longest answer always set).

The working record of each step, with what was tested and what went wrong, is
in [`../test-log.md`](../test-log.md).
