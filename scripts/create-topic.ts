// Create the HCS topic that Alter's decisions are logged to, on TESTNET, and
// save its ID to .env as HCS_TOPIC_ID.
//
//   pnpm --filter @alter/scripts create-topic
//
// The owner account pays. The topic's submit key is the AGENT's public key, so
// only the agent can write to it. There is no admin key: the topic and its
// messages cannot be changed or deleted by anyone.
import { PublicKey, TopicCreateTransaction } from "@hashgraph/sdk";
import { hashscanTopic, makeClient, mirrorGet, requireEnv } from "@alter/chain";
import { loadRootEnv } from "@alter/chain/node-env";
import { fail, saveEnvValue } from "./env-file.js";

loadRootEnv();
if (process.env.HCS_TOPIC_ID && !process.argv.includes("--force")) {
  fail("create-topic", `HCS_TOPIC_ID is already ${process.env.HCS_TOPIC_ID}. Pass --force to create another topic.`);
}

const agentId = requireEnv("AGENT_ACCOUNT_ID");
const agent = await mirrorGet<{ key: { _type: string; key: string } }>(`/api/v1/accounts/${agentId}`);
if (agent.key._type !== "ECDSA_SECP256K1") fail("create-topic", `agent key type is ${agent.key._type}, expected ECDSA`);

const client = makeClient(requireEnv("OWNER_ACCOUNT_ID"), requireEnv("OWNER_KEY"));
try {
  const response = await new TopicCreateTransaction()
    .setTopicMemo("Alter decision log (testnet)")
    .setSubmitKey(PublicKey.fromStringECDSA(agent.key.key))
    .execute(client);
  const topicId = (await response.getReceipt(client)).topicId!.toString();
  saveEnvValue("HCS_TOPIC_ID", topicId);
  console.log(`created topic ${topicId}; only agent ${agentId} can submit\n  ${hashscanTopic(topicId)}`);
} finally {
  client.close();
}
