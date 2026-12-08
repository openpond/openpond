import { Buffer } from "node:buffer";
import path from "node:path";
import { PythonVariableSummarySchema, type TerminalPythonRequest } from "@openpond/contracts";

// The helper inspects exact built-in types only. It does not evaluate an input
// expression, traverse a collection or call a user-defined repr or accessor.
const bootstrap = String.raw`
def __openpond_setup():
    import base64, json, sys
    namespace = globals()
    encode = base64.urlsafe_b64encode
    decode = base64.urlsafe_b64decode
    dumps = json.dumps
    emit = sys.stdout.write
    flush = sys.stdout.flush
    kind_of, length, text, enumerate_items = type, len, str, enumerate
    compile_code, execute = compile, exec
    truth, integer, real, string, binary = bool, int, float, str, bytes
    containers = ((list, "list"), (tuple, "tuple"), (dict, "dict"), (set, "set"), (frozenset, "frozenset"))

    def summary(value):
        kind = kind_of(value)
        if value is None:
            return "NoneType", "None"
        if kind is truth:
            return "bool", text(value)
        if kind is integer:
            return "int", text(value) if value.bit_length() <= 128 else f"{value.bit_length()} bits"
        if kind is real:
            return "float", text(value)
        if kind is string:
            return "str", f"{length(value)} characters"
        if kind is binary:
            return "bytes", f"{length(value)} bytes"
        for supported, label in containers:
            if kind is supported:
                return label, f"{length(value)} items"
        return "object", "Preview unavailable"

    def run(source, filename, line):
        code = decode(source).decode("utf-8")
        execute(compile_code("\n" * (line - 1) + code, decode(filename).decode("utf-8"), "exec"), namespace)

    def variables(request_id):
        rows = []
        for index, (name, value) in enumerate_items(namespace.items()):
            if index >= 2000 or length(rows) == 64:
                break
            if kind_of(name) is not string or name.startswith("_") or length(name) > 100 or not name.isidentifier():
                continue
            label, preview = summary(value)
            rows.append({"name": name, "type": label, "value": preview})
        payload = encode(dumps(rows, ensure_ascii=False, separators=(",", ":")).encode("utf-8")).decode("ascii")
        emit("\x1b]1337;OpenPond;python_variables;sequence=0;requestId=" + request_id + ";rows=" + payload + "\x07")
        flush()

    runtime = encode(sys.executable.encode("utf-8")).decode("ascii")
    version = ".".join(str(item) for item in sys.version_info[:3])
    sys.ps1 = "\x01\x1b]1337;OpenPond;python_ready;sequence=0;runtime=" + runtime + ";version=" + version + "\x07\x02>>> "
    return run, variables

__openpond_run, __openpond_variables = __openpond_setup()
del __openpond_setup
`;

export const pythonTerminalArgs = ["-i", "-c", bootstrap];

export function pythonTerminalCommand(request: TerminalPythonRequest, cwd: string) {
  if (request.type === "python_variables") return `__openpond_variables("${request.requestId}")\r`;
  const { code, source } = request;
  if (source && (path.isAbsolute(source.path) || source.path.split(/[\\/]/).some(part =>
    !part || part === "." || part === ".." || Array.from(part).some(character => character.charCodeAt(0) < 32)))) return null;
  const filename = source ? path.join(cwd, source.path) : "<selection>";
  const encode = (value: string) => Buffer.from(value).toString("base64url");
  // Python's URL-safe decoder still requires the usual padding.
  const padded = (value: string) => {
    const encoded = encode(value);
    return encoded.padEnd(Math.ceil(encoded.length / 4) * 4, "=");
  };
  return `__openpond_run("${padded(code)}", "${padded(filename)}", ${source?.line ?? 1})\r`;
}

export function parsePythonVariableRows(value: string) {
  try {
    const rows = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as unknown;
    const parsed = PythonVariableSummarySchema.array().max(64).safeParse(rows);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
