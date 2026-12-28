"use client";

import { useId, useMemo, useRef, useState } from "react";
import { MapPin, X } from "lucide-react";
import { cityOptions, suggestCities } from "@/data/cityDirectory";

type Props = {
  value: string;
  onChange: (city: string) => void;
  label?: string;
  error?: string | null;
  required?: boolean;
  filter?: boolean;
  extra?: string[];
};

export default function CityInput({ value, onChange, label = "Город", error, required, filter, extra }: Props) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(-1);
  const [editing, setEditing] = useState(false);
  const options = useMemo(() => cityOptions(extra), [extra]);
  const choices = useMemo(() => {
    const list = suggestCities(options, editing ? value : "");
    return filter ? [{ value: "", name: "Вся Россия", region: "", key: "" }, ...list] : list;
  }, [editing, value, filter, options]);

  function close() {
    setOpen(false);
    setCursor(-1);
    setEditing(false);
  }
  function select(city: string) {
    onChange(city);
    close();
    input.current?.blur();
  }

  return (
    <div className="relative min-w-0" data-field="city">
      <div className="relative">
        <MapPin
          size={19}
          aria-hidden
          className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-blue-600"
        />
        <input
          ref={input}
          role="combobox"
          autoComplete="off"
          aria-label={label}
          aria-expanded={open}
          aria-autocomplete="list"
          aria-controls={open ? id : undefined}
          aria-invalid={!!error}
          aria-describedby={error ? id + "-error" : undefined}
          aria-activedescendant={open && choices[cursor] ? id + "-" + cursor : undefined}
          className="input"
          style={{ paddingLeft: 46, paddingRight: 42 }}
          maxLength={120}
          required={required}
          placeholder={filter ? "Вся Россия" : label}
          value={value}
          onFocus={(event) => {
            setOpen(!error);
            event.target.select();
          }}
          onClick={() => setOpen(true)}
          onBlur={close}
          onChange={(event) => {
            setEditing(true);
            setOpen(true);
            setCursor(-1);
            onChange(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Escape" && open) {
              event.preventDefault();
              event.stopPropagation();
              close();
            }
            if (event.key === "Enter" && open) {
              event.preventDefault();
              const option = choices[cursor] ?? (editing ? choices[filter ? 1 : 0] : undefined);
              if (option) select(option.value);
              else close();
            }
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              setOpen(true);
              const i =
                event.key === "ArrowDown" ? Math.min(cursor + 1, choices.length - 1) : Math.max(0, cursor - 1);
              setCursor(i);
              requestAnimationFrame(() =>
                document.getElementById(id + "-" + i)?.scrollIntoView({ block: "nearest" }),
              );
            }
          }}
        />
        {value && (
          <button
            type="button"
            aria-label={filter ? "Искать по всей России" : "Очистить город"}
            className="absolute inset-y-0 right-0 grid w-11 place-items-center text-slate-500 hover:text-blue-700"
            onClick={() => {
              onChange("");
              close();
              if (!filter) input.current?.focus();
            }}
          >
            <X size={17} />
          </button>
        )}
      </div>
      {error && (
        <p id={id + "-error"} role="alert" className="mt-1.5 text-sm font-medium text-red-700">
          {error}
        </p>
      )}
      {open && (
        <div
          id={id}
          role="listbox"
          aria-label="Населённые пункты"
          className="absolute left-0 top-[60px] z-50 max-h-56 w-full min-w-0 overflow-y-auto overscroll-contain rounded-2xl border border-slate-200 bg-white p-1.5 text-left shadow-lg"
          onMouseDown={(event) => event.preventDefault()}
        >
          {choices.map((option, i) => (
            <div
              key={option.key}
              id={id + "-" + i}
              role="option"
              aria-selected={i === cursor}
              className={`cursor-pointer rounded-xl px-3 py-2 text-sm text-slate-900 hover:bg-blue-50 ${i === cursor ? "bg-blue-50" : ""}`}
              onClick={() => select(option.value)}
            >
              <span className="block font-semibold">{option.name}</span>
              {option.region && <span className="block text-xs font-normal text-slate-500">{option.region}</span>}
            </div>
          ))}
          {!choices.length && (
            <div role="presentation" className="px-3 py-2 text-sm font-normal text-slate-500">
              Можно оставить своё название
            </div>
          )}
        </div>
      )}
    </div>
  );
}
