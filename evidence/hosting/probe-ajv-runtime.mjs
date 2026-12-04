import Ajv2020 from "ajv/dist/2020.js";
import schema from "../../kit/contract/query.schema.json";
export default { async fetch() {
  try { const ajv = new Ajv2020({ allErrors: true, strict: false }); const v = ajv.compile(schema); return Response.json({ ok: true, valid: v({}) }); }
  catch (e) { return Response.json({ ok: false, err: String(e.message).slice(0,200) }); }
}};
