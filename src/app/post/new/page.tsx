"use client";
import PaymentMethods from "@/components/PaymentMethods";
import type { PublicationPaymentMethod } from "@/lib/payment-methods";
import { VatPaymentOption } from "@/components/VatPayment";
import FreePlacementDialog from "@/components/FreePlacementDialog";
import { useFreePlacement } from "@/lib/useFreePlacement";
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
import { FREE_LIMIT, isFreeCatalog, type FreeCatalog } from "@/lib/free-placement";
import { uploadAuthHeaders } from "@/lib/uploadAuth";
import { normalizeRussianPhone } from "@/lib/phone";

import PublicationVerificationGate from "@/components/PublicationVerificationGate";
import { canAccountPublish, isAccountVerified } from "@/lib/accountVerification";
import { useAuth } from "@/components/AuthProvider";
import CatalogPathPicker from "@/components/CatalogPathPicker";
import { getCatalogSectionTitle, emptyCatalogPath } from "@/data/catalogForm";
import type { CatalogPathValue } from "@/data/catalogForm";
import { getApiUrl } from "@/lib/getApiUrl";
import { requestPublicationModeration } from "@/lib/publicationModerationClient";
import {
  buildListingSearchTags,
  getOfferActions,
  getOfferFeatures,
  getOfferGroup,
  getOfferGroupInfo,
  legacyCapabilitiesFromOffer,
} from "@/lib/listingOffer";
import type { ListingMedia } from "@/types";
import { serverTimestamp } from "@/lib/database/client";
import { ArrowLeft, Camera, Check, Loader2, Plus, Send, Trash2, Video, X } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ChangeEvent, FormEvent, useEffect, useMemo, useRef, useState, Suspense } from "react";

type LocalMediaFile = {
  id: string;
  file: File;
  type: "image" | "video";
  previewUrl: string;
};

const MAX_IMAGES = 15;
const MAX_VIDEOS = 3;

function createLocalId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }

  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function getFileType(file: File): "image" | "video" | null {
  if (file.type.startsWith("image/")) return "image";
  if (file.type.startsWith("video/")) return "video";

  return null;
}

async function uploadOneFile(item: LocalMediaFile): Promise<ListingMedia> {
  const formData = new FormData();
  formData.append("file", item.file);

  const response = await fetch(getApiUrl("/api/upload"), {
    headers: await uploadAuthHeaders(),
    method: "POST",
    body: formData,
  });

  const text = await response.text();

  let data: any = null;

  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new Error("API /api/upload не вернул JSON. Проверь src/app/api/upload/route.ts");
  }

  if (!response.ok) {
    throw new Error(data?.error || "Не получилось загрузить файл.");
  }

  if (!data?.url) {
    throw new Error("API /api/upload не вернул ссылку на файл.");
  }

  return data as ListingMedia;
}

type GeocodeResult = {
  lat: number;
  lng: number;
  address: string;
};

async function geocodeAddress(city: string, address?: string): Promise<GeocodeResult | null> {
  const fullAddress = [city, address]
    .map((item) => item?.trim())
    .filter(Boolean)
    .join(", ");

  if (!fullAddress) {
    return null;
  }

  try {
    const response = await fetch(getApiUrl(`/api/geocode?address=${encodeURIComponent(fullAddress)}`));

    const data = await response.json();

    if (!response.ok) {
      console.warn("Не удалось определить координаты:", data?.error);
      return null;
    }

    if (
      typeof data?.lat !== "number" ||
      typeof data?.lng !== "number" ||
      !Number.isFinite(data.lat) ||
      !Number.isFinite(data.lng)
    ) {
      console.warn("Геокодер вернул некорректные координаты:", data);
      return null;
    }

    return {
      lat: data.lat,
      lng: data.lng,
      address: data.address || fullAddress,
    };
  } catch (error) {
    console.warn("Ошибка геокодинга:", error);
    return null;
  }
}

export default function NewListingPage() {
  return (
    <Suspense
      fallback={
        <main className="app-page" role="status">
          Загружаем форму
        </main>
      }
    >
      <ListingEntry />
    </Suspense>
  );
}

function ListingEntry() {
  const { user, loading } = useAuth();
  const catalog = useSearchParams().get("catalog");
  const initial = isFreeCatalog(catalog) ? catalog : null;
  if (loading && !user)
    return (
      <main className="app-page" role="status">
        Проверяем вход
      </main>
    );
  return <ListingForm key={(user?.uid || "guest") + ":" + initial} initial={initial} />;
}

function ListingForm({ initial }: { initial: FreeCatalog | null }) {
  const router = useRouter();
  const { user, profile, loading } = useAuth();
  const data = usePublicationForm(profile);
  const { title, description, city, phone, address, pickedLocation, locationBusy, error, setError, errors, clear } =
    data;
  const submissionLock = useRef(false);

  const [publicationRequestId, setPublicationRequestId] = useState(newAccountRequestId);
  const [path, setPath] = useState(() => emptyCatalogPath(initial ?? "services"));
  const { catalogSection, catalogCategoryId, catalogCategoryTitle, catalogGroupId, category, subcategory } = path;
  const access = useFreePlacement(!loading && canAccountPublish(profile) ? user?.uid : undefined);
  const [stage, setStage] = useState<"resume" | "choose" | "form">(initial && user ? "resume" : "choose");
  const [chooserOpen, setChooserOpen] = useState(false);
  const [acceptsVat, setAcceptsVat] = useState(false);
  const [paymentMethods, setPaymentMethods] = useState<PublicationPaymentMethod[]>([]);
  useEffect(() => {
    if (stage !== "resume" || loading || !initial || access.loading) return;
    const slot = access.data?.[initial];
    setStage(slot?.active && slot.remaining > 0 ? "form" : "choose");
  }, [stage, initial, access.loading, access.data, loading]);

  const [priceFrom, setPriceFrom] = useState("");
  const [minimumWorkAmount, setMinimumWorkAmount] = useState("");
  const [minimumWorkUnit, setMinimumWorkUnit] = useState("м²");

  const initialOfferGroup = getOfferGroup("", catalogSection);
  const [offerAction, setOfferAction] = useState(getOfferActions(initialOfferGroup)[0]?.id || "");
  const [offerActionIds, setOfferActionIds] = useState<string[]>(
    [getOfferActions(initialOfferGroup)[0]?.id || ""].filter(Boolean),
  );
  const [offerFeatures, setOfferFeatures] = useState<Record<string, boolean>>({});

  const [mediaFiles, setMediaFiles] = useState<LocalMediaFile[]>([]);
  const [isSaving, setIsSaving] = useState(false);

  const offerGroup = useMemo(() => getOfferGroup(category, catalogSection), [category, catalogSection]);
  const offerGroupInfo = useMemo(() => getOfferGroupInfo(offerGroup), [offerGroup]);
  const offerActions = useMemo(() => getOfferActions(offerGroup), [offerGroup]);
  const offerFeatureOptions = useMemo(() => getOfferFeatures(offerGroup), [offerGroup]);
  const imageCount = mediaFiles.filter((item) => item.type === "image").length;
  const videoCount = mediaFiles.filter((item) => item.type === "video").length;

  function handleCatalogPathChange(next: CatalogPathValue) {
    const categoryChanged = next.catalogSection !== catalogSection || next.catalogCategoryId !== catalogCategoryId;
    setPath(next);
    clear("category", "subcategory");
    if (next.catalogSection !== catalogSection) {
      setMinimumWorkAmount("");
      clear("minimumWorkAmount");
    }
    if (categoryChanged) {
      const nextGroup = getOfferGroup(next.category, next.catalogSection);
      const firstAction = getOfferActions(nextGroup)[0]?.id || "";
      setOfferAction(firstAction);
      setOfferActionIds([firstAction].filter(Boolean));
      setOfferFeatures({});
    }
  }

  function toggleOfferAction(actionId: string) {
    setOfferActionIds((current) => {
      const next = current.includes(actionId) ? current.filter((id) => id !== actionId) : [...current, actionId];
      const safe = next.length ? next : [actionId];
      setOfferAction(safe[0]);
      return safe;
    });
  }

  function toggleOfferFeature(featureId: string) {
    setOfferFeatures((current) => ({
      ...current,
      [featureId]: !current[featureId],
    }));
  }

  function handleMediaSelect(event: ChangeEvent<HTMLInputElement>) {
    setError("");

    const files = Array.from(event.target.files || []);

    if (!files.length) {
      return;
    }

    const preparedFiles: LocalMediaFile[] = [];

    let nextImageCount = imageCount;
    let nextVideoCount = videoCount;

    for (const file of files) {
      const fileType = getFileType(file);

      if (!fileType) {
        setError("Можно добавлять только фото и видео.");
        continue;
      }

      if (fileType === "image" && nextImageCount >= MAX_IMAGES) {
        setError(`Можно добавить максимум ${MAX_IMAGES} фото.`);
        continue;
      }

      if (fileType === "video" && nextVideoCount >= MAX_VIDEOS) {
        setError(`Можно добавить максимум ${MAX_VIDEOS} видео.`);
        continue;
      }

      if (fileType === "image" && file.size > 10 * 1024 * 1024) {
        setError("Фото слишком большое. Максимум 10 МБ.");
        continue;
      }

      if (fileType === "video" && file.size > 80 * 1024 * 1024) {
        setError("Видео слишком большое. Максимум 80 МБ.");
        continue;
      }

      preparedFiles.push({
        id: createLocalId(),
        file,
        type: fileType,
        previewUrl: URL.createObjectURL(file),
      });

      if (fileType === "image") nextImageCount += 1;
      if (fileType === "video") nextVideoCount += 1;
    }

    if (preparedFiles.length) {
      setMediaFiles((current) => [...current, ...preparedFiles]);
    }

    event.target.value = "";
  }

  function removeMediaFile(id: string) {
    setMediaFiles((current) => {
      const found = current.find((item) => item.id === id);

      if (found) {
        URL.revokeObjectURL(found.previewUrl);
      }

      return current.filter((item) => item.id !== id);
    });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user || locationBusy || submissionLock.current) return;
    if (!canAccountPublish(profile)) {
      router.push("/profile");
      return;
    }
    if (
      data.invalid("listing", path, {
        priceFrom,
        paymentMethods,
        minimumWorkAmount: offerGroup === "services" ? minimumWorkAmount : null,
      })
    )
      return;
    submissionLock.current = true;
    setIsSaving(true);
    setError("");

    try {
      if (!(await access.ensure(catalogSection))) {
        setChooserOpen(true);
        return;
      }
      const uploadedMedia: ListingMedia[] = [];

      for (const item of mediaFiles) {
        const uploaded = await uploadOneFile(item);
        uploadedMedia.push(uploaded);
      }

      const imageUrls = uploadedMedia.filter((item) => item.type === "image").map((item) => item.url);

      const videoUrls = uploadedMedia.filter((item) => item.type === "video").map((item) => item.url);

      const geo = pickedLocation || (await geocodeAddress(city.trim(), address.trim()));

      const enabledFeatureIds = Object.entries(offerFeatures)
        .filter(([, enabled]) => enabled)
        .map(([featureId]) => featureId);

      const searchTags = buildListingSearchTags({
        title: title.trim(),
        description: description.trim(),
        category,
        subcategory,
        city: city.trim(),
        group: offerGroup,
        actionId: offerAction,
        actionIds: offerActionIds,
        enabledFeatureIds,
      });
      const capabilities = Array.from(
        new Set(
          offerActionIds.flatMap((actionId) => legacyCapabilitiesFromOffer(offerGroup, actionId, offerFeatures)),
        ),
      );
      const listingRef = await createAccountPublication(
        "listing",
        {
          title: title.trim(),
          description: description.trim(),
          acceptsVat,
          paymentMethods,
          category,
          subcategory,
          city: city.trim(),
          address: address.trim(),

          location: geo
            ? {
                lat: geo.lat,
                lng: geo.lng,
                address: geo.address,
              }
            : null,
          lat: geo?.lat ?? null,
          lng: geo?.lng ?? null,
          geocodedAddress: geo?.address ?? "",

          phone: normalizeRussianPhone(phone),
          priceFrom: optionalNumber(priceFrom),

          catalogSection,
          catalogCategoryId,
          catalogCategoryTitle,
          catalogGroupId: catalogGroupId || null,
          catalogGroupTitle: catalogGroupId ? catalogCategoryTitle : "",
          catalogPath: [getCatalogSectionTitle(catalogSection), catalogCategoryTitle, subcategory].filter(Boolean),
          capabilities,
          searchGroup: offerGroup,
          offerAction,
          offerActions: offerActionIds,
          offerActionLabel: offerActions
            .filter((action) => offerActionIds.includes(action.id))
            .map((action) => action.label)
            .join(" · "),
          offerFeatures,
          minimumWorkAmount:
            offerGroup === "services" && minimumWorkAmount ? optionalNumber(minimumWorkAmount) : null,
          minimumWorkUnit: offerGroup === "services" && minimumWorkAmount ? minimumWorkUnit : "",
          searchTags,
          searchText: searchTags.join(" "),
          searchVersion: 1,

          media: uploadedMedia,
          imageUrls,
          videoUrls,

          authorId: user.uid,
          authorName: profile?.displayName || user.displayName || user.email || "Пользователь",
          verified: isAccountVerified(profile),
          isVerified: isAccountVerified(profile),
          authorVerified: isAccountVerified(profile),
          authorAvatarUrl: profile?.avatarUrl || user.photoURL || "",
          accountType: profile?.accountType || "individual",

          viewsCount: 0,
          favoritesCount: 0,

          moderationStatus: "pending",
          moderationReason: "",
          moderationSubmittedAt: serverTimestamp(),
          moderationSource: "web",
          createdAt: serverTimestamp(),
        },
        publicationRequestId,
      );
      setPublicationRequestId(newAccountRequestId());

      void requestPublicationModeration("listing", listingRef.id);
      alert("Отправили объявление на проверку, обычно она занимает до 5 минут");
      router.push("/profile");
    } catch (uploadError) {
      if (["activation-required", "free-limit-used"].includes((uploadError as { code?: string })?.code || "")) {
        void access.refresh();
        setChooserOpen(true);
        return;
      }
      data.submitError(uploadError);
    } finally {
      submissionLock.current = false;
      setIsSaving(false);
    }
  }

  if (loading)
    return (
      <main className="app-page" role="status">
        Проверяем вход
      </main>
    );
  if (user && !canAccountPublish(profile)) return <PublicationVerificationGate />;
  if (stage === "resume")
    return (
      <main className="app-page" role="status">
        Проверяем доступные размещения
      </main>
    );

  const slot = access.data?.[catalogSection];
  return (
    <main className="mx-auto min-h-screen max-w-4xl px-3 py-5 sm:px-6 sm:py-8">
      {(stage === "choose" || chooserOpen) && (
        <FreePlacementDialog
          access={access}
          guest={!user}
          initial={stage === "form" ? catalogSection : initial}
          onClose={() => {
            if (stage === "form") setChooserOpen(false);
            else router.replace("/");
          }}
          onContinue={(next) => {
            if (!user) {
              router.push(placementAuthLink("listing", next));
              return;
            }
            if (next !== catalogSection) handleCatalogPathChange(emptyCatalogPath(next));
            setStage("form");
            setChooserOpen(false);
          }}
        />
      )}
      {stage === "form" && user && (
        <>
          <Link href="/" className="mb-4 inline-flex items-center gap-2 text-sm font-semibold text-blue-700">
            <ArrowLeft size={17} /> Назад
          </Link>
          <form
            ref={data.form}
            noValidate
            onSubmit={handleSubmit}
            className="space-y-6 rounded-3xl border border-slate-200 bg-white p-4 text-slate-950 sm:p-8"
          >
            <header>
              <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Новое объявление</h1>
              <p className="mt-2 text-sm text-slate-600">
                {slot && (
                  <>
                    Доступно {slot.remaining} из {FREE_LIMIT} бесплатных размещений
                  </>
                )}
              </p>
              <p className="mt-1 text-sm text-slate-600">
                Объявление публикуется на месяц, продлить его можно один раз бесплатно
              </p>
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
              errors={errors}
              value={path}
              onChange={handleCatalogPathChange}
              onChooseCatalog={() => {
                void access.refresh();
                setChooserOpen(true);
              }}
            />
            <PublicationFields data={data} />
            <section className="mt-6 rounded-[24px] sm:mt-8 sm:rounded-[30px] border border-blue-100 bg-[linear-gradient(135deg,#eff6ff_0%,#ffffff_58%,#f8fbff_100%)] p-5 md:p-6">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <p className="text-xs font-black uppercase tracking-[0.18em] text-[#0057ff]">Точная фильтрация</p>

                  <h2 className="mt-2 text-2xl font-black text-gray-950">Что вы предлагаете?</h2>

                  <p className="mt-2 max-w-2xl text-sm font-medium leading-6 text-gray-500">
                    {offerActions.length > 1
                      ? "Можно выбрать несколько вариантов, чтобы клиентам было проще найти ваше предложение"
                      : "Основной вариант уже выбран, дополнительные возможности отметьте ниже"}
                  </p>
                </div>

                <div className="inline-flex shrink-0 items-center gap-2 rounded-2xl bg-white px-4 py-3 text-sm font-black text-[#0057ff] shadow-sm ring-1 ring-blue-100">
                  <span className="text-xl">{offerGroupInfo.emoji}</span>
                  {offerGroupInfo.title}
                </div>
              </div>

              <div className="mt-5 grid gap-3 md:grid-cols-3">
                {offerActions.map((action) => {
                  const active = offerActionIds.includes(action.id);

                  return (
                    <button
                      key={action.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleOfferAction(action.id)}
                      className={[
                        "group relative min-h-[128px] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#0057ff] rounded-[24px] border p-4 text-left transition duration-300",
                        active
                          ? "border-[#0057ff] bg-[#0057ff] text-white shadow-xl shadow-blue-600/20"
                          : "border-white bg-white text-gray-950 shadow-sm hover:-translate-y-0.5 hover:border-blue-200 hover:shadow-lg",
                      ].join(" ")}
                    >
                      <div
                        className={[
                          "flex h-9 w-9 items-center justify-center rounded-2xl transition",
                          active ? "bg-white text-[#0057ff]" : "bg-blue-50 text-[#0057ff]",
                        ].join(" ")}
                      >
                        {active ? (
                          <Check size={19} strokeWidth={3} />
                        ) : (
                          <span className="h-2.5 w-2.5 rounded-full bg-[#0057ff]" />
                        )}
                      </div>

                      <p
                        className={["mt-4 text-base font-black", active ? "text-white" : "text-gray-950"].join(" ")}
                      >
                        {action.label}
                      </p>

                      <p
                        className={[
                          "mt-1 text-xs font-bold leading-5",
                          active ? "text-blue-100" : "text-gray-500",
                        ].join(" ")}
                      >
                        {action.description}
                      </p>
                    </button>
                  );
                })}
              </div>

              <div className="mt-6">
                <OptionsPanel>
                  <AmountField
                    name="priceFrom"
                    label="Цена от, ₽"
                    data={data}
                    value={priceFrom}
                    onChange={setPriceFrom}
                  />
                  {offerGroup === "services" ? (
                    <div className="mt-6 rounded-[22px] border border-blue-100 bg-white p-4 sm:p-5">
                      <h3 className="font-black text-slate-950">Минимальный объём заказа</h3>
                      <p className="mt-1 text-sm font-medium text-slate-500">
                        Укажите, с какого объёма вы готовы взять работу, или оставьте поле пустым
                      </p>
                      <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_180px]">
                        <AmountField
                          name="minimumWorkAmount"
                          label="Минимальный объём"
                          data={data}
                          value={minimumWorkAmount}
                          onChange={setMinimumWorkAmount}
                        />
                        <select
                          aria-label="Единица минимального объёма"
                          value={minimumWorkUnit}
                          onChange={(event) => setMinimumWorkUnit(event.target.value)}
                          className="input"
                        >
                          {["м²", "м³", "пог м", "шт", "часов", "смен"].map((unit) => (
                            <option key={unit}>{unit}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                  ) : null}

                  <div className="mt-6">
                    <h3 className="text-base font-black text-gray-950">Дополнительные возможности</h3>

                    <p className="mt-1 text-sm font-medium text-gray-500">Отметьте всё, что доступно клиенту</p>

                    <div className="mt-4 grid gap-3 sm:grid-cols-2">
                      {offerFeatureOptions.map((feature) => {
                        const active = Boolean(offerFeatures[feature.id]);

                        return (
                          <button
                            key={feature.id}
                            type="button"
                            aria-pressed={active}
                            onClick={() => toggleOfferFeature(feature.id)}
                            className={[
                              "flex min-h-[76px] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#0057ff] items-center gap-3 rounded-[22px] border px-4 py-3 text-left transition duration-300",
                              active
                                ? "border-[#0057ff] bg-white shadow-md shadow-blue-500/10"
                                : "border-white bg-white/75 hover:border-blue-200 hover:bg-white",
                            ].join(" ")}
                          >
                            <span
                              className={[
                                "flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border transition",
                                active
                                  ? "border-[#0057ff] bg-[#0057ff] text-white"
                                  : "border-gray-200 bg-gray-50 text-gray-300",
                              ].join(" ")}
                            >
                              <Check size={19} strokeWidth={3} />
                            </span>

                            <span>
                              <span className="block text-sm font-black text-gray-950">{feature.label}</span>
                              <span className="mt-1 block text-xs font-bold leading-5 text-gray-500">
                                {feature.description}
                              </span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <PaymentMethods
                    value={paymentMethods}
                    onChange={(value) => {
                      setPaymentMethods(value);
                      data.clear("paymentMethods");
                    }}
                    disabled={isSaving}
                    error={errors.paymentMethods}
                  />
                  <VatPaymentOption checked={acceptsVat} onChange={setAcceptsVat} />
                </OptionsPanel>
              </div>
            </section>
            <section className="rounded-2xl border border-slate-200 p-4">
              <h2 className="text-lg font-bold">Фото и видео</h2>
              <input
                id="listing-media-input"
                type="file"
                accept="image/*,video/*"
                multiple
                onChange={handleMediaSelect}
                className="hidden"
              />

              <label
                htmlFor="listing-media-input"
                className="mt-5 flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl bg-[#0057ff] px-5 py-3 sm:inline-flex sm:w-auto font-black text-white shadow-lg shadow-blue-500/20 transition hover:-translate-y-0.5"
              >
                <Plus size={18} />
                Добавить фото или видео
              </label>

              <div className="mt-5 flex flex-wrap gap-4 text-sm font-black text-gray-500">
                <span className="inline-flex items-center gap-2">
                  <Camera size={17} className="text-[#0057ff]" />
                  Фото: {imageCount}/{MAX_IMAGES}
                </span>

                <span className="inline-flex items-center gap-2">
                  <Video size={17} className="text-[#0057ff]" />
                  Видео: {videoCount}/{MAX_VIDEOS}
                </span>
              </div>

              {mediaFiles.length > 0 && (
                <div className="mt-6 grid grid-cols-2 gap-4 md:grid-cols-4">
                  {mediaFiles.map((item) => (
                    <div
                      key={item.id}
                      className="relative overflow-hidden rounded-3xl bg-white shadow-sm ring-1 ring-gray-100"
                    >
                      {item.type === "image" ? (
                        <img src={item.previewUrl} alt="Фото объявления" className="h-36 w-full object-cover" />
                      ) : (
                        <video src={item.previewUrl} className="h-36 w-full object-cover" controls />
                      )}

                      <button
                        type="button"
                        onClick={() => removeMediaFile(item.id)}
                        className="absolute right-2 top-2 flex h-9 w-9 items-center justify-center rounded-full bg-red-500 text-white shadow-lg"
                      >
                        <X size={18} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {mediaFiles.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    mediaFiles.forEach((item) => URL.revokeObjectURL(item.previewUrl));
                    setMediaFiles([]);
                  }}
                  className="mt-4 inline-flex items-center gap-2 text-sm font-semibold text-red-700"
                >
                  <Trash2 size={16} /> Удалить все файлы
                </button>
              )}
            </section>
            <SubmissionError message={error} />
            <button
              type="submit"
              disabled={isSaving || locationBusy}
              className="btn-primary w-full justify-center py-4 disabled:opacity-60"
            >
              {isSaving ? <Loader2 size={19} className="animate-spin" /> : <Send size={19} />}
              {isSaving ? "Отправляем объявление" : "Разместить объявление"}
            </button>
          </form>
        </>
      )}
    </main>
  );
}
