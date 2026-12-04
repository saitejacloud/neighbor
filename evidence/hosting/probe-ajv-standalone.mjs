import validate from "./validate-query.gen.mjs";
export default { async fetch() { return Response.json({ ok: true, valid: validate({}), errs: validate.errors?.length }); } };
