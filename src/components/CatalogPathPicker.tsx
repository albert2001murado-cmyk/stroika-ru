"use client";

import { useMemo, useRef, useState } from "react";
import {
  CATALOG_FORM_SECTIONS,
  emptyCatalogPath,
  getCatalogFormCategories,
  getCatalogSectionTitle,
  type CatalogPathValue,
} from "@/data/catalogForm";
import { normalizeCatalogText } from "@/lib/catalogSelection";
import { FieldError, fieldProps, type Issues } from "./FormFeedback";

type Props = {
  value: CatalogPathValue;
  onChange: (next: CatalogPathValue) => void;
  onChooseCatalog?: () => void;
  errors: Issues;
};

function FindSubcategory({ options, choose }: { options: string[]; choose: (name: string) => void }) {
  const details = useRef<HTMLDetailsElement>(null);
  const [text, setText] = useState("");
  const query = normalizeCatalogText(text);
  const matches = options.filter((name) => normalizeCatalogText(name).includes(query));
  function select(name: string) {
    choose(name);
    setText("");
    if (details.current) details.current.open = false;
    document.getElementById("subcategory")?.focus({ preventScroll: true });
  }
  return (
    <details ref={details} className="mt-2 text-sm">
      <summary className="cursor-pointer font-semibold text-blue-700">Найти подкатегорию</summary>
      <input
        value={text}
        type="search"
        aria-label="Поиск подкатегории"
        placeholder="Введите название"
        className="input mt-2"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          if (matches.length === 1) select(matches[0]);
        }}
      />
      <div className="mt-1 max-h-44 overflow-y-auto rounded-xl border border-slate-200 p-1">
        {matches.length ? (
          matches.map((name) => (
            <button
              type="button"
              key={name}
              className="block w-full rounded-lg px-3 py-2.5 text-left hover:bg-blue-50"
              onClick={() => select(name)}
            >
              {name}
            </button>
          ))
        ) : (
          <p className="p-2 text-slate-600">В этой категории нет такого варианта</p>
        )}
      </div>
    </details>
  );
}

export default function CatalogPathPicker({ value, onChange, onChooseCatalog, errors }: Props) {
  const section = value.catalogSection;
  const categories = useMemo(() => getCatalogFormCategories(section), [section]);
  const selected = categories.find((option) => option.id === value.catalogCategoryId);
  function changeCategory(id: string) {
    const category = categories.find((option) => option.id === id);
    const empty = emptyCatalogPath(section);
    onChange(
      category
        ? {
            ...empty,
            category: category.category,
            catalogCategoryId: category.id,
            catalogGroupId: category.groupId,
            catalogCategoryTitle: category.title,
          }
        : empty,
    );
  }

  return (
    <div className="space-y-4">
      {onChooseCatalog ? (
        <div className="flex items-center justify-between gap-3 rounded-2xl bg-blue-50 px-4 py-3">
          <span className="font-semibold text-blue-950">{getCatalogSectionTitle(section)}</span>
          <button
            type="button"
            onClick={onChooseCatalog}
            className="shrink-0 text-sm font-bold text-blue-700 hover:underline"
          >
            Сменить каталог
          </button>
        </div>
      ) : (
        <fieldset>
          <legend className="mb-2 text-sm font-bold">Каталог *</legend>
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
            {CATALOG_FORM_SECTIONS.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={section === item.id}
                className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-semibold hover:border-blue-400 aria-pressed:border-blue-600 aria-pressed:bg-blue-50 aria-pressed:text-blue-700"
                onClick={() => {
                  if (section !== item.id) onChange(emptyCatalogPath(item.id));
                }}
              >
                {item.title}
              </button>
            ))}
          </div>
        </fieldset>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="min-w-0">
          <label htmlFor="category" className="mb-2 block text-sm font-bold">
            Категория *
          </label>
          <select
            {...fieldProps("category", errors.category)}
            id="category"
            className="input w-full truncate"
            required
            value={value.catalogCategoryId}
            onChange={(event) => changeCategory(event.target.value)}
          >
            <option value="">Выберите категорию</option>
            {categories.map((option) => (
              <option key={option.id} value={option.id}>
                {option.title}
              </option>
            ))}
          </select>
          <FieldError name="category" message={errors.category} />
        </div>
        <div className="min-w-0">
          <label htmlFor="subcategory" className="mb-2 block text-sm font-bold">
            Подкатегория *
          </label>
          <select
            {...fieldProps("subcategory", errors.subcategory)}
            id="subcategory"
            className="input w-full truncate disabled:bg-slate-50 disabled:text-slate-500"
            required
            disabled={!selected}
            value={value.subcategory}
            onChange={(event) => onChange({ ...value, subcategory: event.target.value })}
          >
            <option value="">Выберите подкатегорию</option>
            {selected?.subcategories.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <FieldError name="subcategory" message={errors.subcategory} />
          {selected && selected.subcategories.length > 8 && (
            <FindSubcategory
              key={section + selected.id}
              options={selected.subcategories}
              choose={(subcategory) => onChange({ ...value, subcategory })}
            />
          )}
        </div>
      </div>
    </div>
  );
}
