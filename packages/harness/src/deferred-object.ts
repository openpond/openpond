import { z } from "zod";

/**
 * Keep optional domain shapes unallocated until validation or shape inspection.
 * This is an ordinary ZodObject, preserving composition and JSON Schema APIs.
 */
export function deferredObject<Shape extends z.ZodRawShape>(shape: () => Shape): z.ZodObject<Shape> {
  return new z.ZodObject(definition(shape)) as z.ZodObject<Shape>;
}

// Calling .strict() spreads the definition and reads the shape getter.
// Set the same rejecting catchall at construction to keep the fields lazy.
export function deferredStrictObject<Shape extends z.ZodRawShape>(shape: () => Shape): z.ZodObject<Shape, z.core.$strict> {
  return new z.ZodObject(definition(shape, z.never())) as z.ZodObject<Shape, z.core.$strict>;
}

function definition<Shape extends z.ZodRawShape>(shape: () => Shape, catchall?: z.ZodNever) {
  let resolved: Shape | undefined;
  return {
    type: "object" as const,
    ...(catchall && { catchall }),
    get shape() {
      return resolved ??= shape();
    },
  };
}
