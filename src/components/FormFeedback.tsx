"use client";

import { useRef, useState } from "react";

export type Issues = Record<string, string | null | undefined>;

export function cleanMessage(message: string) {
  return message.trim().replace(/[.]+$/u, "");
}

export function FieldError({ name, message }: { name: string; message?: string | null }) {
  return message ? (
    <p id={name + "-error"} role="alert" className="mt-1.5 text-sm font-medium leading-5 text-red-700">
      {cleanMessage(message)}
    </p>
  ) : null;
}

export function fieldProps(name: string, message?: string | null) {
  return {
    name,
    "aria-invalid": Boolean(message),
    "aria-describedby": message ? name + "-error" : undefined,
  };
}

// Query in DOM order, not object order. A closed details panel has no layout until opened.
export function useFormFeedback() {
  const form = useRef<HTMLFormElement>(null);
  const [errors, setErrors] = useState<Issues>({});
  function report(issues: Issues) {
    setErrors(issues);
    if (!Object.values(issues).some(Boolean)) return false;
    requestAnimationFrame(() => {
      const first = form.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-problem="true"]');
      if (!first) return;
      for (let node = first.parentElement; node; node = node.parentElement) {
        if (node instanceof HTMLDetailsElement) node.open = true;
      }
      if (!first.matches(":disabled")) first.focus({ preventScroll: true });
      first.scrollIntoView({ behavior: "instant", block: "center" });
    });
    return true;
  }
  function clear(...fields: string[]) {
    setErrors((previous) => {
      if (!fields.some((field) => previous[field])) return previous;
      const next = { ...previous };
      for (const field of fields) delete next[field];
      return next;
    });
  }
  return { form, errors, clear, report };
}
