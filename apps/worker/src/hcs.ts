import { createHash } from "node:crypto";
import { TopicMessageSubmitTransaction, type Client } from "@hashgraph/sdk";
import { HcsMessageSchema, type HcsMessage } from "@alter/core";

export const HCS_MAX_BYTES = 1024;

export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** The exact bytes written to the topic. Throws if the entry is invalid or 1 KB or larger. */
export function encodeHcsMessage(message: HcsMessage): string {
  const json = JSON.stringify(HcsMessageSchema.parse(message));
  const bytes = Buffer.byteLength(json, "utf8");
  if (bytes >= HCS_MAX_BYTES) throw new Error(`HCS entry is ${bytes} bytes; the limit is ${HCS_MAX_BYTES}`);
  return json;
}

/** Write one entry to the topic and return its sequence number. */
export async function submitHcsMessage(client: Client, topicId: string, message: HcsMessage): Promise<number> {
  const response = await new TopicMessageSubmitTransaction()
    .setTopicId(topicId)
    .setMessage(encodeHcsMessage(message))
    .execute(client);
  const receipt = await response.getReceipt(client);
  return Number(receipt.topicSequenceNumber);
}
