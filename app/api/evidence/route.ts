import { AGENT1_RECORDS, AGENT2_RECORDS, agent1Download, evidencePack } from "../../../lib/public/recorded";

// GET /api/evidence?run=agent2-run-20261221-1122 : the evidence pack of one recorded run of Agent 2, as a download.
// GET /api/evidence?run=agent1-run-20261218-1434 : one recorded run of Agent 1 with its score, as a download.
// No AI is called and nothing is written. Only the stored runs can be asked for.
export async function GET(request: Request) {
  const run = new URL(request.url).searchParams.get("run") ?? "";
  const isAgent1 = Object.hasOwn(AGENT1_RECORDS, run);
  if (!isAgent1 && !Object.hasOwn(AGENT2_RECORDS, run)) {
    return Response.json({ error: "Unknown run.", runs: [...Object.keys(AGENT1_RECORDS), ...Object.keys(AGENT2_RECORDS)] }, { status: 404 });
  }
  const body = isAgent1 ? agent1Download(run) : evidencePack(run);
  return new Response(JSON.stringify(body, null, 1), {
    headers: {
      "content-type": "application/json",
      "content-disposition": `attachment; filename="${isAgent1 ? "agent1-record" : "evidence-pack"}-${run}.json"`,
      "cache-control": "public, max-age=3600",
    },
  });
}
