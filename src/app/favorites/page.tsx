"use client";
import { matchesPaymentMethod, type PaymentFilter } from "@/lib/payment-methods";
import { PaymentMethodFilter, PaymentMethodLabel } from "@/components/PaymentMethods";
import { usePublicationExpiry } from "@/lib/usePublicationExpiry";

import { useAuth } from "@/components/AuthProvider";
import { db } from "@/lib/firebase";
import { isPublicationApproved } from "@/lib/moderation";
import type { Timestamp } from "@/lib/database/client";
import { collection, deleteDoc, doc, getDoc, onSnapshot } from "@/lib/database/client";
import { Heart, MapPin, Search, Trash2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

type FavoriteItem = {
  id: string;
  listingId: string;
  title: string;
  city?: string;
  priceFrom?: number | null;
  imageUrl?: string;
  publication?: unknown;
  createdAt?: Timestamp;
};

function getFavoriteTime(item: FavoriteItem) {
  return item.createdAt?.toMillis?.() || 0;
}

export default function FavoritesPage() {
  const { user, loading } = useAuth();

  const [favorites, setFavorites] = useState<FavoriteItem[]>([]);
  usePublicationExpiry(favorites, setFavorites, false, item => item.publication);
  const [paymentMethod, setPaymentMethod] = useState<PaymentFilter>("");
  const [search, setSearch] = useState("");

  useEffect(() => {
    if (!user) {
      setFavorites([]);
      return;
    }

    const favoritesRef = collection(db, "users", user.uid, "favorites");

    const unsub = onSnapshot(favoritesRef, async (snapshot) => {
      const candidates = snapshot.docs.map((docItem) => ({
        id: docItem.id,
        ...docItem.data(),
      })) as FavoriteItem[];

      const checked = await Promise.all(
        candidates.map(async (item) => {
          const listingSnap = await getDoc(doc(db, "listings", item.listingId));
          if (!listingSnap.exists() || !isPublicationApproved(listingSnap.data())) return null;
          return { ...item, publication: listingSnap.data() };
        })
      );

      const data = checked.filter(Boolean) as FavoriteItem[];
      data.sort((a, b) => getFavoriteTime(b) - getFavoriteTime(a));
      setFavorites(data);
    });

    return () => unsub();
  }, [user]);

  const filteredFavorites = useMemo(() => {
    const value = search.trim().toLowerCase();

    return favorites.filter((item) => {
      if (!matchesPaymentMethod(item.publication, paymentMethod)) return false;
      if (!value) return true;
      return (
        item.title?.toLowerCase().includes(value) ||
        item.city?.toLowerCase().includes(value)
      );
    });
  }, [favorites, search, paymentMethod]);

  async function removeFavorite(listingId: string) {
    if (!user) return;

    await deleteDoc(doc(db, "users", user.uid, "favorites", listingId));
  }

  if (loading) {
    return (
      <main className="min-h-screen bg-[#f5f7fb] px-3 py-6 sm:px-5 sm:py-10">
        <div className="mx-auto max-w-6xl">Загрузка...</div>
      </main>
    );
  }

  if (!user) {
    return (
      <main className="min-h-screen bg-[#f5f7fb] px-3 py-6 sm:px-5 sm:py-10">
        <div className="mx-auto max-w-xl rounded-[24px] bg-white p-6 sm:rounded-[30px] sm:p-8 text-center shadow-sm">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-3xl bg-red-50 text-red-500">
            <Heart className="fill-red-500" size={30} />
          </div>

          <h1 className="mt-5 text-2xl font-black text-gray-950 sm:text-3xl">
            Войдите, чтобы сохранять объявления
          </h1>

          <p className="mt-3 text-gray-500">
            Избранное будет храниться в аккаунте и открываться с любого устройства.
          </p>

          <Link href="/auth" className="btn-primary mt-6 inline-flex">
            Войти
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#f5f7fb] px-3 py-5 sm:px-5 sm:py-8">
      <div className="mx-auto max-w-6xl">
        <section className="rounded-[26px] bg-[#0057ff] p-5 sm:rounded-[34px] sm:p-8 text-white">
          <p className="font-black text-[#ffd233]">Строва</p>

          <h1 className="mt-3 text-3xl font-black sm:text-4xl">Избранные анкеты</h1>

          <p className="mt-3 max-w-2xl text-blue-50">
            Здесь хранятся все услуги и исполнители, которые вы сохранили.
          </p>
        </section>

        <section className="mt-5 rounded-[24px] bg-white p-4 sm:mt-6 sm:rounded-[30px] sm:p-5 shadow-sm">
          <div className="relative">
            <Search
              className="absolute left-5 top-1/2 -translate-y-1/2 text-gray-400"
              size={21}
            />

            <input
              className="input"
              style={{ paddingLeft: "60px" }}
              placeholder="Поиск в избранном"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <PaymentMethodFilter value={paymentMethod} onChange={setPaymentMethod} />
        </section>

        <section className="mt-6">
          {filteredFavorites.length === 0 ? (
            <div className="rounded-[24px] bg-white p-6 text-center sm:rounded-[30px] sm:p-10 shadow-sm">
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-3xl bg-red-50 text-red-500">
                <Heart className="fill-red-500" size={30} />
              </div>

              <h2 className="mt-5 text-2xl font-black text-gray-950">
                {favorites.length ? "Ничего не найдено" : "Пока ничего не сохранено"}
              </h2>

              <p className="mt-2 text-gray-500">
                {favorites.length ? "Измените запрос или способ оплаты" : "Нажмите на сердечко, чтобы сохранить объявление"}
              </p>

              <Link href="/" className="btn-primary mt-6 inline-flex">
                Смотреть объявления
              </Link>
            </div>
          ) : (
            <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
              {filteredFavorites.map((item) => (
                <article
                  key={item.id}
                  className="group overflow-hidden rounded-[24px] bg-white sm:rounded-[30px] shadow-sm transition hover:-translate-y-1 hover:shadow-xl"
                >
                  <Link href={`/listing/${item.listingId}`} className="block">
                    <div className="relative h-44 bg-blue-50 sm:h-52">
                      {item.imageUrl ? (
                        <img
                          src={item.imageUrl}
                          alt={item.title}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full items-center justify-center text-3xl font-black text-blue-200">
                          Строва
                        </div>
                      )}

                      <div className="absolute right-4 top-4 flex h-11 w-11 items-center justify-center rounded-full bg-white text-red-500 shadow-lg">
                        <Heart className="fill-red-500" size={20} />
                      </div>
                    </div>

                    <div className="p-4 sm:p-5">
                      <h2 className="line-clamp-2 text-xl font-black text-gray-950 group-hover:text-[#0057ff]">
                        {item.title}
                      </h2>
                      <PaymentMethodLabel methods={item.publication} />

                      {item.city && (
                        <p className="mt-3 flex items-center gap-2 text-sm font-bold text-gray-500">
                          <MapPin size={16} />
                          {item.city}
                        </p>
                      )}

                      <p className="mt-5 text-2xl font-black text-gray-950">
                        {item.priceFrom
                          ? `от ${item.priceFrom.toLocaleString("ru-RU")} ₽`
                          : "Договорная"}
                      </p>
                    </div>
                  </Link>

                  <div className="px-4 pb-4 sm:px-5 sm:pb-5">
                    <button
                      type="button"
                      onClick={() => removeFavorite(item.listingId)}
                      className="flex w-full items-center justify-center gap-2 rounded-2xl bg-red-50 px-4 py-3 font-black text-red-600 transition hover:bg-red-100"
                    >
                      <Trash2 size={18} />
                      Убрать из избранного
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
