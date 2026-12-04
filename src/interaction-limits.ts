// Business work may include engine shutdown or media decoding. Leave a minute
// for the local transport to return before the native MCP client expires.
// A media prompt or reference path can expand when JSON-escaped.
export const INTERACTION_LIMITS=Object.freeze({connectMs:15000,businessMs:600000,nativeToolSeconds:660,requestBytes:384*1024,responseBytes:2*1024*1024});
// Reserve room for JSON, base64 rounding and ordinary tool metadata.
export const TOOL_IMAGE_BYTES=Math.floor((INTERACTION_LIMITS.responseBytes-64*1024)*3/4);
// Bound the serialized MCP text envelope seen by Codex, including its
// second layer of JSON escaping in Code Mode.
export const WORKER_APPROVAL_INSPECTION_BYTES = 32 * 1024;
