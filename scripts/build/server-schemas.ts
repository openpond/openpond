import { readFile } from "node:fs/promises";
import type { Plugin } from "esbuild";
import { deferSchemaShapes, workspacePackageJs } from "./defer-schema-shapes.js";
import { schemaMarker } from "./schema-bindings.js";
import { fromRoot } from "./shared-esbuild.js";

export const serverSchemas: Plugin = {
  name: "server-schemas",
  setup(build) {
    const helper = fromRoot("packages", "harness", "dist", "deferred-object.js");
    build.onLoad({ filter: /[\\/]apps[\\/]server[\\/]src[\\/].*\.ts$/ }, async ({ path }) => {
      const source = await readFile(path, "utf8");
      return { contents: deferSchemaShapes(path, source, helper, schemaMarker) ?? source, loader: "ts" };
    });
    build.onLoad({ filter: workspacePackageJs }, async ({ path }) => {
      const contents = deferSchemaShapes(path, await readFile(path, "utf8"), helper, schemaMarker);
      if (contents) return { contents };
    });
  },
};
