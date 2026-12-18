import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // Agent 1's route reads these data files on the server, so they must travel with the deployed app.
  outputFileTracingIncludes: {
    "/api/agent1/step": ["./data/policy.md", "./data/first-mandate.json", "./data/history/bpi2019-payments.csv", "./data/cases/planted-records.json"],
  },
};

export default nextConfig;
