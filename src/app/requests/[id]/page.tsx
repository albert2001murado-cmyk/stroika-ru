"use client";
import { PaymentMethodLabel } from "@/components/PaymentMethods";
import { VatBadge } from "@/components/VatPayment";
import ListingAuthorVerifiedBadge from "@/components/ListingAuthorVerifiedBadge";
import { isPublicationExpired } from "@/lib/publication-lifetime";
import { usePublicationClock } from "@/lib/usePublicationExpiry";
import PublicationTerm from "@/components/PublicationTerm";
import { getPublicProfile } from "@/lib/publicProfiles";

import SharePublicationButton from "@/components/SharePublicationButton";

import { useAuth } from "@/components/AuthProvider";
import ReportDialog from "@/components/ReportDialog";
import { db } from "@/lib/firebase";
import { isPublicationApproved, isReviewApproved } from "@/lib/moderation";
import { reviewErrorMessage } from "@/lib/review-text";
import { submitPublicationReview } from "@/lib/reviewModeration";
import {
  contactAllowsCalls,
  contactAllowsMessages,
} from "@/lib/contactPreference";
import type { CustomerRequest, Review } from "@/types";
import { firestoreDateToMillis } from "@/types";
import {
  doc,
  collection,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  query,
  where,
} from "@/lib/database/client";
import {
  ArrowLeft,
  BadgeCheck,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  CircleDollarSign,
  Clock3,
  Edit3,
  Eye,
  ImageIcon,
  MapPin,
  MessageCircle,
  Phone,
  Sparkles,
  Star,
  UserRound,
  X,
} from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { FormEvent, useEffect, useMemo, useState } from "react";

function formatBudget(request: CustomerRequest) {
  const from = request.budgetFrom ?? request.budget ?? null;
  const to = request.budgetTo ?? null;

  if (from && to) {
    return `${from.toLocaleString("ru-RU")}–${to.toLocaleString("ru-RU")} ₽`;
  }

  if (from) return `от ${from.toLocaleString("ru-RU")} ₽`;
  if (to) return `до ${to.toLocaleString("ru-RU")} ₽`;
  return "По договорённости";
}

function formatDate(value: CustomerRequest["createdAt"]) {
  const millis = firestoreDateToMillis(value);

  if (!millis) return "Дата не указана";

  return new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(millis));
}

function makeRequestChatId(requestId: string, firstUid: string, secondUid: string) {
  return `request_${requestId}_${[firstUid, secondUid].sort().join("_")}`;
}

export default function CustomerRequestPage() {
  const params = useParams();
  const router = useRouter();
  const { user, profile } = useAuth();

  const requestId =
    typeof params?.id === "string"
      ? params.id
      : Array.isArray(params?.id)
        ? params.id[0]
        : "";

  const [request, setRequest] = useState<CustomerRequest | null>(null);
  usePublicationClock([request]);
  const [loading, setLoading] = useState(true);
  const [activeImageIndex, setActiveImageIndex] = useState(0);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [customerPhone, setCustomerPhone] = useState("");
  const [chatLoading, setChatLoading] = useState(false);
  const [chatError, setChatError] = useState("");
  const [reviews, setReviews] = useState<Review[]>([]);
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewText, setReviewText] = useState("");
  const [reviewNotice, setReviewNotice] = useState("");
  const [reviewSending, setReviewSending] = useState(false);

  useEffect(() => {
    if (!requestId) {
      setLoading(false);
      return;
    }

    return onSnapshot(
      doc(db, "customerRequests", requestId),
      (snapshot) => {
        if (!snapshot.exists()) {
          setRequest(null);
          setLoading(false);
          return;
        }

        const nextRequest = { id: snapshot.id, ...snapshot.data() } as CustomerRequest;
        const moderator = profile?.role === "moderator" || profile?.role === "admin" || profile?.isModerator === true || profile?.isAdmin === true;
        const canPreview = user?.uid === nextRequest.customerId || moderator;
        setRequest(isPublicationApproved(nextRequest) || canPreview ? nextRequest : null);
        setLoading(false);
      },
      () => setLoading(false)
    );
  }, [profile, requestId, user?.uid]);

  useEffect(() => {
    if (!requestId) return;
    return onSnapshot(query(collection(db, "reviews"), where("requestId", "==", requestId)), (snapshot) => {
      const next = snapshot.docs.map((item) => ({ id: item.id, ...item.data() }) as Review).filter(isReviewApproved);
      next.sort((a, b) => firestoreDateToMillis(b.createdAt) - firestoreDateToMillis(a.createdAt));
      setReviews(next);
    });
  }, [requestId]);

  async function submitReview(event: FormEvent) {
    event.preventDefault();
    if (!user) { router.push("/auth"); return; }
    if (!request || reviewSending) return;
    setReviewSending(true);
    setReviewNotice("");
    try {
      const result = await submitPublicationReview("request", request.id, user.uid, reviewRating, reviewText);
      setReviewNotice(result.message);
      setReviewText("");
      setReviewRating(5);
    } catch (error) {
      setReviewNotice(reviewErrorMessage(error));
    } finally { setReviewSending(false); }
  }

  useEffect(() => {
    let cancelled = false;

    if (!contactAllowsCalls(request?.contactPreference)) {
      setCustomerPhone("");
      return () => {
        cancelled = true;
      };
    }

    const phoneFromRequest = request?.customerPhone?.trim() || "";

    if (phoneFromRequest) {
      setCustomerPhone(phoneFromRequest);
      return () => {
        cancelled = true;
      };
    }

    if (!request?.customerId) {
      setCustomerPhone("");
      return () => {
        cancelled = true;
      };
    }

    getPublicProfile(request.customerId)
      .then((snapshot) => {
        if (cancelled) return;

        const profile = snapshot.exists() ? snapshot.data() : null;
        const phone =
          typeof profile?.phone === "string" ? profile.phone.trim() : "";

        setCustomerPhone(phone);
      })
      .catch(() => {
        if (!cancelled) setCustomerPhone("");
      });

    return () => {
      cancelled = true;
    };
  }, [request?.contactPreference, request?.customerId, request?.customerPhone]);

  async function openCustomerChat() {
    if (isPublicationExpired(request)) return;
    if (!contactAllowsMessages(request?.contactPreference)) return;

    if (!user) {
      router.push("/auth");
      return;
    }

    if (!request?.customerId || user.uid === request.customerId || chatLoading) {
      return;
    }

    try {
      setChatLoading(true);
      setChatError("");

      const chatId = makeRequestChatId(request.id, user.uid, request.customerId);
      const currentName =
        profile?.displayName ||
        profile?.name ||
        user.displayName ||
        user.email?.split("@")[0] ||
        "Пользователь";
      const currentAvatar =
        profile?.avatarUrl || profile?.photoURL || user.photoURL || "";
      const customerName = request.customerName || "Заказчик";
      const customerAvatar = request.customerAvatar || "";
      const chatRef = doc(db, "chats", chatId);
      let chatExists = false;

      try {
        chatExists = (await getDoc(chatRef)).exists();
      } catch {
        // Firestore может запретить get для ещё не существующего документа.
        // В таком случае ниже выполняется безопасная попытка create.
      }

      if (chatExists) {
        await setDoc(
          chatRef,
          {
            relatedRequestId: request.id,
            relatedRequestTitle: request.title || "",
            listingTitle: request.title || "",
            listingImageUrl: request.imageUrls?.[0] || "",
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      } else {
        await setDoc(chatRef, {
          id: chatId,
          chatType: "direct",
          participantIds: [user.uid, request.customerId],
          participants: {
            [user.uid]: {
              uid: user.uid,
              displayName: currentName,
              avatarUrl: currentAvatar,
            },
            [request.customerId]: {
              uid: request.customerId,
              displayName: customerName,
              avatarUrl: customerAvatar,
            },
          },
          buyerId: user.uid,
          sellerId: request.customerId,
          clientId: user.uid,
          ownerId: request.customerId,
          relatedRequestId: request.id,
          relatedRequestTitle: request.title || "",
          listingTitle: request.title || "",
          listingImageUrl: request.imageUrls?.[0] || "",
          updatedAt: serverTimestamp(),
          createdAt: serverTimestamp(),
        });
      }

      router.push(`/messages/${encodeURIComponent(chatId)}`);
    } catch (openChatError) {
      console.error("[request] Failed to open chat", openChatError);
      setChatError("Не получилось открыть чат. Повторите попытку.");
    } finally {
      setChatLoading(false);
    }
  }

  const images = useMemo(() => request?.imageUrls?.filter(Boolean) || [], [request]);

  useEffect(() => {
    if (activeImageIndex >= images.length) {
      setActiveImageIndex(0);
    }
  }, [activeImageIndex, images.length]);

  useEffect(() => {
    if (!galleryOpen) return;

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setGalleryOpen(false);
      if (event.key === "ArrowLeft") {
        setActiveImageIndex((current) =>
          images.length ? (current - 1 + images.length) % images.length : 0
        );
      }
      if (event.key === "ArrowRight") {
        setActiveImageIndex((current) =>
          images.length ? (current + 1) % images.length : 0
        );
      }
    }

    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKeyDown);

    return () => {
      document.body.style.overflow = "";
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [galleryOpen, images.length]);

  function showPreviousImage() {
    setActiveImageIndex((current) =>
      images.length ? (current - 1 + images.length) % images.length : 0
    );
  }

  function showNextImage() {
    setActiveImageIndex((current) =>
      images.length ? (current + 1) % images.length : 0
    );
  }

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f2f6fd] px-3 sm:px-5">
        <div className="flex items-center gap-3 rounded-[24px] bg-white px-7 py-5 font-black text-slate-700 shadow-[0_18px_60px_rgba(15,23,42,0.08)] ring-1 ring-slate-200/70">
          <span className="h-5 w-5 animate-spin rounded-full border-[3px] border-blue-100 border-t-[#0057ff]" />
          Загружаем заявку...
        </div>
      </main>
    );
  }

  if (!request || (isPublicationExpired(request) && user?.uid !== request.customerId && !(profile?.role === "moderator" || profile?.role === "admin" || profile?.isModerator === true || profile?.isAdmin === true))) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f2f6fd] px-3 sm:px-5">
        <div className="w-full max-w-lg rounded-[24px] bg-white p-6 sm:rounded-[34px] sm:p-9 text-center shadow-[0_24px_80px_rgba(15,23,42,0.10)] ring-1 ring-slate-200/70">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-blue-50 text-[#0057ff]">
            <ImageIcon size={31} />
          </div>
          <h1 className="mt-5 text-2xl font-black text-slate-950 sm:text-3xl">Заявка не найдена</h1>
          <p className="mt-3 text-slate-500">Возможно, публикация была удалена или закрыта.</p>
          <Link
            href="/requests"
            className="mt-7 inline-flex items-center gap-2 rounded-2xl bg-[#0057ff] px-6 py-3.5 font-black text-white transition hover:-translate-y-0.5 hover:bg-[#004de6] hover:shadow-lg active:scale-95"
          >
            <ArrowLeft size={18} />
            Вернуться к заявкам
          </Link>
        </div>
      </main>
    );
  }

  const isOwner = user?.uid === request.customerId;
  const isActive = request.status === "active" && !isPublicationExpired(request);
  const allowMessages = contactAllowsMessages(request.contactPreference);
  const allowCalls = contactAllowsCalls(request.contactPreference);
  const currentImage = images[activeImageIndex] || "";

  return (
    <main className="min-h-screen bg-[#f2f6fd] pb-10 sm:pb-16">
      <div className="pointer-events-none fixed inset-x-0 top-0 h-[520px] bg-[radial-gradient(circle_at_15%_10%,rgba(0,87,255,0.14),transparent_34%),radial-gradient(circle_at_85%_12%,rgba(56,189,248,0.14),transparent_30%)]" />

      <div className="relative mx-auto max-w-7xl px-3 py-4 sm:px-6 sm:py-6 lg:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/requests"
            className="group inline-flex items-center gap-2 rounded-2xl bg-white px-5 py-3 font-black text-slate-800 shadow-sm ring-1 ring-slate-200/80 transition duration-300 hover:-translate-y-0.5 hover:text-[#0057ff] hover:shadow-lg active:scale-95"
          >
            <ArrowLeft className="transition-transform duration-300 group-hover:-translate-x-1" size={18} />
            Назад
          </Link>

          {isOwner ? (
            <Link
              href={`/requests/${request.id}/edit`}
              className="group inline-flex items-center gap-2 rounded-2xl bg-[#0057ff] px-5 py-3 font-black text-white shadow-lg shadow-blue-600/20 transition duration-300 hover:-translate-y-0.5 hover:bg-[#004de6] hover:shadow-xl active:scale-95"
            >
              <Edit3 className="transition-transform duration-300 group-hover:-rotate-6" size={18} />
              Редактировать
            </Link>
          ) : null}
        </div>

        <section className="relative mt-4 overflow-hidden rounded-[26px] bg-gradient-to-br from-[#0864ff] via-[#0057ff] to-[#0044cf] px-4 py-6 text-white shadow-[0_28px_90px_rgba(0,87,255,0.20)] sm:mt-5 sm:rounded-[40px] sm:px-8 sm:py-8 md:py-10 lg:px-11">
          <div className="pointer-events-none absolute -right-24 -top-28 h-80 w-80 rounded-full bg-white/10 blur-2xl" />
          <div className="pointer-events-none absolute -bottom-32 left-1/3 h-72 w-72 rounded-full bg-cyan-300/10 blur-3xl" />

          <div className="relative grid gap-8 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-end">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-white px-3.5 py-1.5 text-xs font-black text-[#0057ff] shadow-sm">
                  {request.category || "Строительные работы"}
                </span>

                {request.urgency === "urgent" ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-orange-500 px-3.5 py-1.5 text-xs font-black text-white shadow-sm">
                    <Sparkles size={14} />
                    Срочно
                  </span>
                ) : null}

                <span
                  className={`rounded-full px-3.5 py-1.5 text-xs font-black shadow-sm ${
                    isActive ? "bg-emerald-500 text-white" : "bg-slate-900/25 text-white"
                  }`}
                >
                  {isPublicationExpired(request) ? "Срок истёк" : isActive ? "Открыта" : "Закрыта"}
                </span>
              </div>

              <PaymentMethodLabel methods={request} />
              <VatBadge publication={request} />
              <h1 className="mt-5 max-w-4xl text-3xl font-black leading-[1.06] tracking-[-0.035em] sm:mt-6 sm:text-5xl lg:text-6xl">
                {request.title}
              </h1>
                <PublicationTerm kind="request" publication={request} />
              {isPublicationApproved(request) ? <SharePublicationButton kind="request" id={requestId} title={request.title || "Объявление"} /> : null}

              <div className="mt-7 flex flex-wrap gap-3 text-sm font-bold text-blue-50">
                <span className="inline-flex items-center gap-2 rounded-2xl bg-white/10 px-4 py-2.5 ring-1 ring-white/15 backdrop-blur-sm">
                  <MapPin size={17} />
                  {request.city || "Город не указан"}
                </span>
                <span className="inline-flex items-center gap-2 rounded-2xl bg-white/10 px-4 py-2.5 ring-1 ring-white/15 backdrop-blur-sm">
                  <CalendarDays size={17} />
                  {request.deadline || "Срок по договорённости"}
                </span>
              </div>
            </div>

            <div className="rounded-[22px] bg-white/12 p-4 sm:rounded-[28px] ring-1 ring-white/15 backdrop-blur-md">
              <p className="text-xs font-black uppercase tracking-[0.16em] text-blue-100">Заказчик</p>
              <div className="mt-3 flex items-center gap-4">
                <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-[22px] bg-white/15 ring-1 ring-white/20">
                  {request.customerAvatar ? (
                    <img
                      src={request.customerAvatar}
                      alt={request.customerName || "Заказчик"}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <UserRound size={30} />
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <p className="truncate text-xl font-black">
                    {request.customerName || "Заказчик"}
                  </p>
                  <ListingAuthorVerifiedBadge listing={request} userId={request.customerId} className="mt-1.5 bg-white" />
                </div>
              </div>
            </div>
          </div>
        </section>

        <div className="mt-5 grid gap-5 sm:mt-6 sm:gap-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
          <div className="space-y-6">
            <section className="overflow-hidden rounded-[24px] bg-white p-3 shadow-[0_22px_70px_rgba(15,23,42,0.08)] ring-1 ring-slate-200/70 sm:rounded-[34px] sm:p-5">
              {images.length ? (
                <>
                  <button
                    type="button"
                    onClick={() => setGalleryOpen(true)}
                    className="group relative block aspect-[4/3] w-full overflow-hidden rounded-[20px] sm:aspect-[16/10] sm:rounded-[28px] bg-slate-100 text-left"
                  >
                    <img
                      src={currentImage}
                      alt={`Фото заявки ${activeImageIndex + 1}`}
                      className="h-full w-full object-cover transition duration-700 ease-out group-hover:scale-[1.025]"
                    />
                    <span className="absolute inset-0 bg-gradient-to-t from-slate-950/45 via-transparent to-transparent opacity-80" />

                    <span className="absolute bottom-4 left-4 inline-flex items-center gap-2 rounded-2xl bg-slate-950/65 px-3.5 py-2 text-xs font-black text-white backdrop-blur-md">
                      <ImageIcon size={15} />
                      Открыть фото
                    </span>

                    <span className="absolute bottom-4 right-4 rounded-2xl bg-white px-3.5 py-2 text-xs font-black text-slate-950 shadow-lg">
                      {activeImageIndex + 1} / {images.length}
                    </span>
                  </button>

                  {images.length > 1 ? (
                    <div className="mt-4 flex gap-3 overflow-x-auto pb-1">
                      {images.map((image, index) => (
                        <button
                          type="button"
                          key={`${image}-${index}`}
                          onClick={() => setActiveImageIndex(index)}
                          className={`relative h-20 w-28 shrink-0 overflow-hidden rounded-2xl transition duration-300 hover:-translate-y-0.5 active:scale-95 ${
                            activeImageIndex === index
                              ? "ring-[3px] ring-[#0057ff] ring-offset-2"
                              : "opacity-70 hover:opacity-100"
                          }`}
                        >
                          <img
                            src={image}
                            alt={`Миниатюра ${index + 1}`}
                            className="h-full w-full object-cover"
                          />
                        </button>
                      ))}
                    </div>
                  ) : null}
                </>
              ) : (
                <div className="flex min-h-72 flex-col items-center justify-center rounded-[28px] bg-gradient-to-br from-blue-50 to-slate-50 px-6 text-center">
                  <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-white text-[#0057ff] shadow-sm">
                    <ImageIcon size={30} />
                  </div>
                  <h2 className="mt-4 text-xl font-black text-slate-950">Фотографии не добавлены</h2>
                  <p className="mt-2 max-w-md text-sm leading-6 text-slate-500">
                    Заказчик подробно описал задачу ниже.
                  </p>
                </div>
              )}
            </section>

            <section className="rounded-[24px] bg-white p-4 shadow-[0_22px_70px_rgba(15,23,42,0.07)] ring-1 ring-slate-200/70 sm:rounded-[34px] sm:p-8">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-blue-50 text-[#0057ff]">
                  <MessageCircle size={21} />
                </div>
                <div>
                  <p className="text-xs font-black uppercase tracking-[0.15em] text-[#0057ff]">Подробности</p>
                  <h2 className="mt-1 text-2xl font-black text-slate-950">Описание задачи</h2>
                </div>
              </div>

              <p className="mt-5 whitespace-pre-wrap text-base leading-7 text-slate-600 sm:mt-6 sm:leading-8">
                {request.description}
              </p>
            </section>

            <section className="rounded-[24px] bg-white p-4 shadow-[0_22px_70px_rgba(15,23,42,0.07)] ring-1 ring-slate-200/70 sm:rounded-[34px] sm:p-8">
              <div className="flex items-end justify-between gap-3"><div><p className="text-xs font-black uppercase tracking-[0.15em] text-[#0057ff]">Единая история</p><h2 className="mt-1 text-2xl font-black text-slate-950">Отзывы о заказчике</h2></div><span className="rounded-2xl bg-blue-50 px-3 py-2 text-sm font-black text-[#0057ff]">{reviews.length}</span></div>
              {!isOwner ? <form onSubmit={submitReview} className="mt-5 grid gap-3"><select value={reviewRating} onChange={(event) => setReviewRating(Number(event.target.value))} className="input bg-white font-bold">{[5,4,3,2,1].map((value) => <option key={value} value={value}>{value} — {value === 5 ? "отлично" : value === 4 ? "хорошо" : value === 3 ? "нормально" : value === 2 ? "плохо" : "очень плохо"}</option>)}</select><textarea disabled={reviewSending} maxLength={1000} value={reviewText} onChange={(event) => setReviewText(event.target.value)} className="input min-h-28 resize-y" placeholder="Расскажите, как прошла работа с заказчиком" /><button disabled={reviewSending || reviewText.trim().length < 3} className="rounded-2xl bg-[#0057ff] px-5 py-3 font-black text-white disabled:opacity-50">{reviewSending ? "Отправляем..." : "Отправить на модерацию"}</button></form> : null}
              {reviewNotice && <p role="status" className="mt-3 text-sm font-medium text-slate-700">{reviewNotice}</p>}
              <div className="mt-5 grid gap-3">{reviews.length ? reviews.map((review) => <article key={review.id} className="rounded-[22px] bg-slate-50 p-4"><div className="flex items-center justify-between gap-2"><p className="font-black text-slate-950">{review.authorName || "Пользователь"}</p><div className="flex">{[1,2,3,4,5].map((star) => <Star key={star} size={15} className={star <= Number(review.rating || 0) ? "fill-amber-400 text-amber-400" : "text-slate-300"} />)}</div></div><p className="mt-3 text-sm font-medium leading-6 break-words text-slate-600">{review.text}</p><time className="mt-2 block text-xs font-bold text-slate-400">{formatDate(review.createdAt as any)}</time>
                {user && user.uid !== review.authorId && <ReportDialog targetType="review" targetId={review.id} targetOwnerId={review.authorId} targetTitle="Отзыв"
                  buttonClassName="mt-3 inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-red-700" />}
              </article>) : <p className="rounded-[22px] bg-slate-50 p-5 text-sm font-bold text-slate-500">Отзывов пока нет.</p>}</div>
            </section>
          </div>

          <aside className="space-y-5 lg:sticky lg:top-28">
            <section className="rounded-[24px] bg-white p-4 shadow-[0_22px_70px_rgba(15,23,42,0.08)] ring-1 ring-slate-200/70 sm:rounded-[34px] sm:p-6">
              <p className="text-xs font-black uppercase tracking-[0.15em] text-[#0057ff]">Условия заказа</p>

              <div className="mt-5 space-y-3">
                <div className="flex items-start gap-4 rounded-[22px] bg-[#f4f7fc] p-4">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-[#0057ff] shadow-sm">
                    <CircleDollarSign size={21} />
                  </span>
                  <div>
                    <p className="text-xs font-bold text-slate-500">Бюджет</p>
                    <p className="mt-1 text-lg font-black text-slate-950">{formatBudget(request)}</p>
                  </div>
                </div>

                <div className="flex items-start gap-4 rounded-[22px] bg-[#f4f7fc] p-4">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-[#0057ff] shadow-sm">
                    <MapPin size={21} />
                  </span>
                  <div>
                    <p className="text-xs font-bold text-slate-500">Город</p>
                    <p className="mt-1 text-lg font-black text-slate-950">{request.city || "Не указан"}</p>
                  </div>
                </div>

                <div className="flex items-start gap-4 rounded-[22px] bg-[#f4f7fc] p-4">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-[#0057ff] shadow-sm">
                    <CalendarDays size={21} />
                  </span>
                  <div>
                    <p className="text-xs font-bold text-slate-500">Желаемый срок</p>
                    <p className="mt-1 text-lg font-black text-slate-950">
                      {request.deadline || "По договорённости"}
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-4 rounded-[22px] bg-[#f4f7fc] p-4">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-[#0057ff] shadow-sm">
                    <Clock3 size={21} />
                  </span>
                  <div>
                    <p className="text-xs font-bold text-slate-500">Опубликовано</p>
                    <p className="mt-1 text-base font-black text-slate-950">{formatDate(request.createdAt)}</p>
                  </div>
                </div>
              </div>

              {(request.viewsCount || request.offersCount) ? (
                <div className="mt-4 flex flex-wrap gap-2">
                  {typeof request.viewsCount === "number" ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1.5 text-xs font-black text-slate-600">
                      <Eye size={14} />
                      {request.viewsCount} просмотров
                    </span>
                  ) : null}
                  {typeof request.offersCount === "number" ? (
                    <span className="rounded-full bg-blue-50 px-3 py-1.5 text-xs font-black text-[#0057ff]">
                      Откликов: {request.offersCount}
                    </span>
                  ) : null}
                </div>
              ) : null}

              {!isOwner && isActive ? (
                <div className="mt-5 space-y-3">
                  {allowMessages ? (
                    <button
                      type="button"
                      onClick={() => void openCustomerChat()}
                      disabled={chatLoading}
                      className="group flex w-full items-center justify-center gap-2 rounded-2xl bg-[#0057ff] px-5 py-4 text-base font-black text-white shadow-lg shadow-blue-600/20 transition duration-300 hover:-translate-y-0.5 hover:bg-[#004de6] hover:shadow-xl active:scale-[0.98] disabled:cursor-wait disabled:opacity-65"
                    >
                      <MessageCircle
                        className="transition-transform duration-300 group-hover:scale-110"
                        size={20}
                      />
                      {chatLoading ? "Открываем чат..." : "Написать заказчику"}
                    </button>
                  ) : null}

                  {allowMessages && chatError ? (
                    <p className="rounded-2xl bg-red-50 px-4 py-3 text-center text-sm font-bold text-red-600">
                      {chatError}
                    </p>
                  ) : null}

                  {allowCalls && customerPhone ? (
                    <a
                      href={`tel:${customerPhone.replace(/[^\d+]/g, "")}`}
                      className="group flex w-full items-center justify-center gap-2 rounded-2xl bg-[#ffd43b] px-5 py-4 text-base font-black text-slate-950 shadow-lg shadow-yellow-400/25 transition duration-300 hover:-translate-y-0.5 hover:bg-[#ffca0a] hover:shadow-xl active:scale-[0.98]"
                    >
                      <Phone
                        className="transition-transform duration-300 group-hover:rotate-[-8deg] group-hover:scale-110"
                        size={20}
                      />
                      Позвонить
                    </a>
                  ) : allowCalls ? (
                    <div className="flex w-full items-center justify-center gap-2 rounded-2xl bg-slate-100 px-5 py-4 text-sm font-black text-slate-400">
                      <Phone size={19} />
                      Телефон не указан
                    </div>
                  ) : null}
                </div>
              ) : null}

              {!isOwner && user ? (
                <div className="mt-3">
                  <ReportDialog targetType="request" targetId={requestId} targetOwnerId={request.customerId || ""} targetTitle={request.title || "Заявка"} buttonClassName="flex w-full items-center justify-center gap-2 rounded-2xl bg-red-50 px-5 py-4 text-sm font-black text-red-600 ring-1 ring-red-100 transition hover:bg-red-100" />
                </div>
              ) : null}

              {isOwner ? (
                <div className="mt-5 rounded-2xl bg-blue-50 px-4 py-3 text-center text-sm font-bold leading-6 text-[#0057ff]">
                  Это ваша заявка. Изменить данные можно кнопкой «Редактировать» сверху.
                </div>
              ) : null}
            </section>
          </aside>
        </div>
      </div>

      {galleryOpen && currentImage ? (
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/95 p-4 backdrop-blur-sm"
          onMouseDown={(event) => {
            if (event.currentTarget === event.target) setGalleryOpen(false);
          }}
        >
          <div className="absolute left-4 top-4 rounded-2xl bg-white/10 px-4 py-2 text-sm font-black text-white ring-1 ring-white/15 backdrop-blur-md sm:left-6 sm:top-6">
            {activeImageIndex + 1} из {images.length}
          </div>

          <button
            type="button"
            aria-label="Закрыть галерею"
            onClick={() => setGalleryOpen(false)}
            className="absolute right-4 top-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-white/10 text-white ring-1 ring-white/20 transition duration-300 hover:rotate-90 hover:bg-white/20 active:scale-90 sm:right-6 sm:top-6"
          >
            <X size={25} />
          </button>

          {images.length > 1 ? (
            <button
              type="button"
              aria-label="Предыдущее фото"
              onClick={showPreviousImage}
              className="absolute left-3 top-1/2 flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-2xl bg-white/10 text-white ring-1 ring-white/20 transition hover:bg-white hover:text-slate-950 active:scale-90 sm:left-6 sm:h-14 sm:w-14"
            >
              <ChevronLeft size={28} />
            </button>
          ) : null}

          <img
            src={currentImage}
            alt={`Фотография заявки ${activeImageIndex + 1}`}
            className="max-h-[88vh] max-w-[88vw] rounded-[24px] object-contain shadow-2xl"
          />

          {images.length > 1 ? (
            <button
              type="button"
              aria-label="Следующее фото"
              onClick={showNextImage}
              className="absolute right-3 top-1/2 flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-2xl bg-white/10 text-white ring-1 ring-white/20 transition hover:bg-white hover:text-slate-950 active:scale-90 sm:right-6 sm:h-14 sm:w-14"
            >
              <ChevronRight size={28} />
            </button>
          ) : null}
        </div>
      ) : null}
    </main>
  );
}
