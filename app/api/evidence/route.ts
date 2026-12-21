import { AGENT2_RECORDS, evidencePack } from "../../../lib/public/recorded";

// GET /api/evidence?run=agent2-run-20261221-1122 : the evidence pack of one recorded run, as a download.
// No AI is called and nothing is written. Only the stored runs can be asked for.
export async function GET(request: Request) {
  const run = new URL(request.url).searchParams.get("run") ?? "";
  if (!Object.hasOwn(AGENT2_RECORDS, run)) {
    return Response.json({ error: "Unknown run.", runs: Object.keys(AGENT2_RECORDS) }, { status: 404 });
  }
  return new Response(JSON.stringify(evidencePack(run), null, 1), {
    headers: {
      "content-type": "application/json",
      "content-disposition": `attachment; filename="evidence-pack-${run}.json"`,
      "cache-control": "public, max-age=3600",
    },
  });
}
