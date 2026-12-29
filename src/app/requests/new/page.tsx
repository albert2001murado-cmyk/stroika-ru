"use client";
import PaymentMethods from "@/components/PaymentMethods";
import { type PublicationPaymentMethod } from "@/lib/payment-methods";
import { VatPaymentOption } from "@/components/VatPayment";
import { createAccountPublication, newAccountRequestId } from "@/lib/accountClient";
import {
  AmountField,
  OptionsPanel,
  PublicationFields,
  SubmissionError,
  usePublicationForm,
} from "@/components/PublicationFormFields";
import { optionalNumber } from "@/lib/publication-validation";
import { placementAuthLink } from "@/lib/placement-navigation";
import { isFreeCatalog, type FreeCatalog } from "@/lib/free-placement";
import { uploadAuthHeaders } from "@/lib/uploadAuth";
import ContactPreferencePicker from "@/components/ContactPreferencePicker";

import PublicationVerificationGate from "@/components/PublicationVerificationGate";
import { canAccountPublish, isAccountVerified } from "@/lib/accountVerification";
import { useAuth } from "@/components/AuthProvider";
import CatalogPathPicker from "@/components/CatalogPathPicker";
import { getCatalogSectionTitle, emptyCatalogPath } from "@/data/catalogForm";
import { requestPublicationModeration } from "@/lib/publicationModerationClient";
import { normalizeRussianPhone } from "@/lib/phone";
import { geocodePublicationLocation } from "@/lib/publication-location-client";
import type { ContactPreference } from "@/lib/contactPreference";
import { serverTimestamp } from "@/lib/database/client";
import { ArrowLeft, ImagePlus, Loader2, Send, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ChangeEvent, FormEvent, useRef, useState, Suspense } from "react";

const MAX_IMAGES = 8;

type LocalImage = {
  id: string;
  file: File;
  previewUrl: string;
};

async function uploadImage(file: File) {
  const formData = new FormData();
  formData.append("file", file);
  formData.append("folder", "customer-requests");

  const response = await fetch("/api/upload", {
    headers: await uploadAuthHeaders(),
    method: "POST",
    body: formData,
  });

  const data = await response.json();
  if (!response.ok) {
    throw new Error(data?.error || "Не получилось загрузить фотографию.");
  }

  const url = data?.url || data?.fileUrl || data?.media?.url;
  if (!url) throw new Error("Сервер не вернул ссылку на фотографию.");
  return url as string;
}

export default function NewRequestPage() {
  return (
    <Suspense
      fallback={
        <main className="app-page" role="status">
          Загружаем форму
        </main>
      }
    >
      <RequestEntry />
    </Suspense>
  );
}

function RequestEntry() {
  const { user, loading } = useAuth();
  const catalog = useSearchParams().get("catalog");
  const initial = isFreeCatalog(catalog) ? catalog : null;
  if (loading && !user)
    return (
      <main className="app-page" role="status">
        Проверяем вход
      </main>
    );
  return <RequestForm key={(user?.uid || "guest") + ":" + initial} initial={initial} />;
}

function RequestForm({ initial }: { initial: FreeCatalog | null }) {
  const router = useRouter();
  const { user, profile, loading } = useAuth();
  const data = usePublicationForm(profile);
  const { title, description, city, phone, address, pickedLocation, locationBusy, error, setError, errors, clear } =
    data;
  const submissionLock = useRef(false);

  const [catalogPath, setCatalogPath] = useState(() => emptyCatalogPath(initial ?? "services"));
  const [publicationRequestId] = useState(newAccountRequestId);
  const [paymentMethods, setPaymentMethods] = useState<PublicationPaymentMethod[]>([]);
  const [acceptsVat, setAcceptsVat] = useState(false);
  const [budgetFrom, setBudgetFrom] = useState("");
  const [budgetTo, setBudgetTo] = useState("");
  const [deadline, setDeadline] = useState("");
  const [urgent, setUrgent] = useState(false);
  const [contactPreference, setContactPreference] = useState<ContactPreference>("both");
  const [images, setImages] = useState<LocalImage[]>([]);
  const [saving, setSaving] = useState(false);
  function handleImages(event: ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.target.files || [])
      .filter((file) => file.type.startsWith("image/"))
      .slice(0, Math.max(0, MAX_IMAGES - images.length));

    const tooLarge = selected.find((file) => file.size > 10 * 1024 * 1024);
    if (tooLarge) {
      setError("Одна из фотографий больше 10 МБ.");
      event.target.value = "";
      return;
    }

    setImages((current) =>
      [
        ...current,
        ...selected.map((file) => ({
          id:
            typeof crypto !== "undefined" && "randomUUID" in crypto
              ? crypto.randomUUID()
              : `${Date.now()}-${Math.random()}`,
          file,
          previewUrl: URL.createObjectURL(file),
        })),
      ].slice(0, MAX_IMAGES),
    );

    setError("");
    event.target.value = "";
  }

  function removeImage(id: string) {
    setImages((current) => {
      const found = current.find((item) => item.id === id);
      if (found) URL.revokeObjectURL(found.previewUrl);
      return current.filter((item) => item.id !== id);
    });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (locationBusy || !user || submissionLock.current) return;
    if (!canAccountPublish(profile)) {
      router.push("/profile");
      return;
    }
    if (data.invalid("request", catalogPath, { budgetFrom, budgetTo })) return;
    const from = optionalNumber(budgetFrom);
    const to = optionalNumber(budgetTo);
    submissionLock.current = true;
    setSaving(true);
    setError("");

    try {
      const imageUrls: string[] = [];
      for (const image of images) {
        imageUrls.push(await uploadImage(image.file));
      }

      const customerName =
        profile?.displayName || profile?.name || user.displayName || user.email?.split("@")[0] || "Заказчик";

      const customerAvatar = profile?.avatarUrl || profile?.photoURL || user.photoURL || "";

      const geo = pickedLocation || (await geocodePublicationLocation(city, address));
      const reference = await createAccountPublication(
        "request",
        {
          customerId: user.uid,
          verified: isAccountVerified(profile),
          isVerified: isAccountVerified(profile),
          customerVerified: isAccountVerified(profile),
          customerName,
          customerAvatar,
          customerPhone: normalizeRussianPhone(phone),
          title: title.trim(),
          description: description.trim(),
          paymentMethods,
          acceptsVat,
          category: catalogPath.category,
          subcategory: catalogPath.subcategory,
          catalogSection: catalogPath.catalogSection,
          catalogCategoryId: catalogPath.catalogCategoryId,
          catalogCategoryTitle: catalogPath.catalogCategoryTitle,
          catalogGroupId: catalogPath.catalogGroupId || null,
          catalogGroupTitle: catalogPath.catalogGroupId ? catalogPath.catalogCategoryTitle : "",
          catalogPath: [
            getCatalogSectionTitle(catalogPath.catalogSection),
            catalogPath.catalogCategoryTitle,
            catalogPath.subcategory,
          ].filter(Boolean),
          searchText: [
            title.trim(),
            description.trim(),
            catalogPath.category,
            catalogPath.catalogCategoryTitle,
            catalogPath.subcategory,
            city.trim(),
          ]
            .join(" ")
            .toLocaleLowerCase("ru-RU"),
          city: city.trim(),
          address: address.trim(),
          location: geo,
          latitude: geo?.lat ?? null,
          longitude: geo?.lng ?? null,
          budget: from,
          budgetFrom: from,
          budgetTo: to,
          deadline: deadline.trim(),
          urgency: urgent ? "urgent" : "normal",
          contactPreference,
          status: "active",
          imageUrls,
          offersCount: 0,
          viewsCount: 0,
          moderationStatus: "pending",
          moderationReason: "",
          moderationSubmittedAt: serverTimestamp(),
          moderationSource: "web",
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        publicationRequestId,
      );

      images.forEach((image) => URL.revokeObjectURL(image.previewUrl));
      void requestPublicationModeration("request", reference.id);
      alert("Отправили заявку на проверку, обычно она занимает до 5 минут");
      router.push("/profile");
    } catch (reason) {
      data.submitError(reason);
    } finally {
      submissionLock.current = false;
      setSaving(false);
    }
  }

  if (loading)
    return (
      <main className="app-page" role="status">
        Проверяем вход
      </main>
    );
  if (!user)
    return (
      <main className="mx-auto max-w-md p-6">
        <h1 className="text-xl font-bold">Войдите, чтобы разместить заявку</h1>
        <Link href={placementAuthLink("request", initial)} className="btn-primary mt-4 inline-flex">
          Войти или зарегистрироваться
        </Link>
      </main>
    );
  if (!canAccountPublish(profile)) return <PublicationVerificationGate />;
  return (
    <main className="mx-auto min-h-screen max-w-4xl px-3 py-5 sm:px-6 sm:py-8">
      <Link
        href="/requests#recommended-listings"
        className="mb-4 inline-flex items-center gap-2 text-sm font-semibold text-blue-700"
      >
        <ArrowLeft size={17} /> К заявкам
      </Link>
      <form
        ref={data.form}
        noValidate
        onSubmit={submit}
        className="space-y-6 rounded-3xl border border-slate-200 bg-white p-4 text-slate-950 sm:p-8"
      >
        <header>
          <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Новая заявка</h1>
          <p className="mt-2 text-sm text-slate-600">
            Количество заявок не ограничено, размещение на месяц бесплатно
          </p>
          <p className="mt-1 text-sm text-slate-600">Когда срок закончится, заявку можно опубликовать снова</p>
          <a
            href="/publication-rules"
            target="_blank"
            rel="noopener"
            className="mt-1 inline-block text-sm font-semibold text-blue-700 hover:underline"
          >
            Правила размещения
          </a>
        </header>
        <p className="text-sm text-slate-500">Звёздочкой отмечены обязательные поля</p>
        <CatalogPathPicker
          value={catalogPath}
          errors={errors}
          onChange={(next) => {
            setCatalogPath(next);
            clear("category", "subcategory");
          }}
        />
        <PublicationFields data={data} request />
        <OptionsPanel>
          <div className="grid gap-4 sm:grid-cols-2">
            <AmountField
              name="budgetFrom"
              label="Бюджет от, ₽"
              data={data}
              value={budgetFrom}
              onChange={setBudgetFrom}
            />
            <AmountField name="budgetTo" label="Бюджет до, ₽" data={data} value={budgetTo} onChange={setBudgetTo} />
          </div>
          <label className="block">
            <span className="mb-2 block text-sm font-bold">Срок выполнения</span>
            <input
              className="input w-full"
              maxLength={200}
              placeholder="В течение недели"
              value={deadline}
              onChange={(event) => setDeadline(event.target.value)}
            />
          </label>
          <label className="flex cursor-pointer items-center gap-3 text-sm font-semibold">
            <input
              type="checkbox"
              className="size-5 accent-blue-600"
              checked={urgent}
              onChange={(event) => setUrgent(event.target.checked)}
            />
            Срочная заявка
          </label>
          <PaymentMethods value={paymentMethods} onChange={setPaymentMethods} />
          <VatPaymentOption checked={acceptsVat} onChange={setAcceptsVat} />
          <ContactPreferencePicker value={contactPreference} onChange={setContactPreference} />
        </OptionsPanel>
        <section>
          <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
            <div>
              <h2 className="text-xl font-black text-gray-950">Фотографии</h2>
              <p className="mt-1 text-sm text-gray-500">До {MAX_IMAGES} фотографий, каждая до 10 МБ</p>
            </div>

            <label className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl bg-blue-50 px-4 py-3 sm:inline-flex sm:w-auto text-sm font-black text-[#0057ff] transition hover:bg-blue-100 active:scale-95">
              <ImagePlus size={19} />
              Добавить фото
              <input
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={handleImages}
                disabled={images.length >= MAX_IMAGES}
              />
            </label>
          </div>

          {images.length ? (
            <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {images.map((image) => (
                <div
                  key={image.id}
                  className="group relative aspect-square overflow-hidden rounded-2xl bg-gray-100"
                >
                  <img src={image.previewUrl} alt="Фото заявки" className="h-full w-full object-cover" />
                  <button
                    type="button"
                    onClick={() => removeImage(image.id)}
                    className="absolute right-2 top-2 flex h-9 w-9 items-center justify-center rounded-xl bg-white/95 text-red-500 shadow-lg transition hover:scale-105"
                  >
                    <Trash2 size={17} />
                  </button>
                </div>
              ))}
            </div>
          ) : null}
        </section>

        <SubmissionError message={error} />
        <button
          type="submit"
          disabled={saving || locationBusy}
          className="btn-primary w-full justify-center py-4 disabled:opacity-60"
        >
          {saving ? <Loader2 className="animate-spin" size={19} /> : <Send size={19} />}
          {saving ? "Отправляем заявку" : "Опубликовать заявку"}
        </button>
      </form>
    </main>
  );
}
