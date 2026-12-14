export { pythonProcessEnv } from "./python-environment.js";
import { writeFileSync } from "node:fs";
import path from "node:path";
import type { TerminalPythonRequest } from "@openpond/contracts";
import { displaySupport } from "./python-display.js";

const bootstrap = String.raw`
def __openpond_setup():
    import base64, json, sys, os, contextlib, traceback
    folder = os.environ.pop("OPENPOND_PYTHON_INPUT")
    namespace = globals()
    encode = base64.urlsafe_b64encode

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

${displaySupport}
    def run(request_id):
        location = os.path.join(folder, request_id+".json")
        with open(location, encoding="utf-8") as handle:
            request = json.load(handle)
        os.unlink(location)
        filename = request["filename"]
        def execute_source():
            if request.get("file"):
                namespace["__file__"] = filename
                sys.argv = [filename]
                sys.path[0:1] = [os.path.dirname(filename)]
            execute(compile_code("\n" * (request["line"] - 1) + request["code"], filename, "exec"), namespace)
        if not request.get("agent"):
            execute_source()
            return
        class Capture(io.StringIO):
            def write(self, data):
                super().write(data[:max(0,8000-self.tell())])
                return len(data)
        capture = Capture()
        ok = "1"
        with contextlib.redirect_stdout(capture), contextlib.redirect_stderr(capture):
            try:
                execute_source()
            except BaseException:
                ok = "0"
                traceback.print_exc()
        output = capture.getvalue()
        print(output,end="")
        emit("\x1b]1337;OpenPond;python_result;sequence=0;requestId="+request_id+";ok="+ok+";data="+encode(output.encode("utf-8","replace")).decode("ascii")+"\x07")
        flush()

    def variables(request_id):
        rows = []
        for index, (name, value) in enumerate_items(namespace.items()):
            if index >= 2000 or length(rows) == 64:
                break
            if kind_of(name) is not string or name.startswith("_") or length(name) > 100 or not name.isidentifier():
                continue
            if value is display or kind_of(value) is kind_of(sys):
                continue
            label, preview = summary(value)
            row = {"name": name, "type": label, "value": preview}
            if label == "object":
                try:
                    detail = scientific(value)
                    if detail:
                        row.update(type=detail[0], value=detail[1][:120], preview=detail[2][:1000])
                except Exception:
                    pass
            rows.append(row)
        payload = encode(dumps(rows, ensure_ascii=False, separators=(",", ":")).encode("utf-8")).decode("ascii")
        emit("\x1b]1337;OpenPond;python_variables;sequence=0;requestId=" + request_id + ";rows=" + payload + "\x07")
        flush()

    runtime = encode(sys.executable.encode("utf-8")).decode("ascii")
    version = ".".join(str(item) for item in sys.version_info[:3])
    prompt = "\x01\x1b]1337;OpenPond;python_ready;sequence=0;runtime=" + runtime + ";version=" + version + "\x07\x02>>> "
    sys.ps1 = Prompt()
    return run, variables

__openpond_run, __openpond_variables = __openpond_setup()
del __openpond_setup
`;

export const pythonTerminalArgs = ["-i", "-c", bootstrap];

export function pythonTerminalCommand(
  request: TerminalPythonRequest,
  cwd: string,
  folder: string,
  agent = false,
) {
  if (request.type === "python_variables") return `__openpond_variables("${request.requestId}")\r`;
  const { code, source } = request;
  if (
    source &&
    (path.isAbsolute(source.path) ||
      source.path
        .split(/[\\/]/)
        .some(
          (part) =>
            !part ||
            part === "." ||
            part === ".." ||
            Array.from(part).some((character) => character.charCodeAt(0) < 32),
        ))
  )
    return null;
  const filename = source ? path.join(cwd, source.path) : "<selection>";
  // The PTY line discipline can truncate pasted source. Pass a short UUID
  // over the terminal and consume the private payload once before executing.
  writeFileSync(
    path.join(folder, request.requestId + ".json"),
    JSON.stringify({
      code,
      filename,
      line: source?.line ?? 1,
      file: request.file,
      agent,
    }),
    { flag: "wx", mode: 0o600 },
  );
  return `__openpond_run("${request.requestId}")\r`;
}
