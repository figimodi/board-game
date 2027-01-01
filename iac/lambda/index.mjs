// Punto d'ingresso di Lambda: archivio su DynamoDB (tabella con chiave id + k)
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { creaHandler } from "./handler.mjs";

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const T = process.env.TABLE_NAME;
const pad = (n) => String(n).padStart(7, "0");

const store = {
  async getMeta(id) { return (await db.send(new GetCommand({ TableName: T, Key: { id, k: "meta" } }))).Item || null; },
  async creaMeta(m) { await db.send(new PutCommand({ TableName: T, Item: m, ConditionExpression: "attribute_not_exists(id)" })); },
  async setMeta(m, vAtteso) { await db.send(new PutCommand({ TableName: T, Item: m, ConditionExpression: "v = :v", ExpressionAttributeValues: { ":v": vAtteso } })); },
  async azioni(id, da) {
    const out = []; let chiave;
    do {
      const r = await db.send(new QueryCommand({ TableName: T, KeyConditionExpression: "id = :i AND k BETWEEN :a AND :b", ExpressionAttributeValues: { ":i": id, ":a": "a#" + pad(da), ":b": "a#~" }, ExclusiveStartKey: chiave }));
      out.push(...r.Items); chiave = r.LastEvaluatedKey;
    } while (chiave);
    return out;
  },
  async aggiungiAzione(a) { await db.send(new PutCommand({ TableName: T, Item: { ...a, k: "a#" + pad(a.n) }, ConditionExpression: "attribute_not_exists(k)" })); },
};

export const handler = creaHandler(store);
