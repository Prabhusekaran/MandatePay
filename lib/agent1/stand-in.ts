import type { ModelPort, ModelTurn } from "./agent";

const WEEKEND = {
  name: "Released at the weekend",
  reason: "The policy has payment runs on Thursdays and Fridays only.",
  policy_clause: 7,
  where: [{ field: "weekday", op: "in", value: ["Saturday", "Sunday"] }],
};

const SCRIPT: Omit<ModelTurn, "usage">[] = [
  { text: "Stand-in, not an AI: I read the policy and the mandate.", tool_calls: [{ id: "s1", name: "read_policy", input: {} }, { id: "s2", name: "read_mandate", input: {} }] },
  { text: "", tool_calls: [{ id: "s3", name: "list_facts", input: {} }] },
  { text: "Stand-in: one fixed check.", tool_calls: [{ id: "s4", name: "try_check", input: { check: WEEKEND } }] },
  { text: "", tool_calls: [{ id: "s5", name: "propose_mandate", input: { conditions: [WEEKEND.name] } }] },
  {
    text: "",
    tool_calls: [
      {
        id: "s6",
        name: "submit_report",
        input: {
          summary: "This is the scripted stand-in. No AI model was called. It only shows that the run page and the steps work.",
          findings: [{ check_name: WEEKEND.name, why: "A fixed example.", policy_clause: 7 }],
          could_not_test: ["Everything: this is not a real run."],
        },
      },
    ],
  },
];

/**
 * A fixed script that plays the model's part, so the run page and the steps can
 * be tried on a developer's machine at no cost. It is not an AI and says so in
 * every record. The app never uses it on AWS.
 */
export const STAND_IN_ID = "scripted-stand-in (no AI)";
export function standInModel(): ModelPort {
  return {
    model_id: STAND_IN_ID,
    async next({ messages }) {
      const turn = messages.filter((m) => m.role === "assistant").length;
      return { ...(SCRIPT[turn] ?? { text: "", tool_calls: [] }), usage: { input_tokens: 0, output_tokens: 0 } };
    },
  };
}
