"use client";

import { useEffect, useState } from "react";
import { useAuth } from "./AuthProvider";
import { VatPaymentOption } from "./VatPayment";
import PaymentMethods from "./PaymentMethods";
import { acceptsVatPayment } from "@/lib/vat";
import { publicationPaymentMethods, type PublicationPaymentMethod } from "@/lib/payment-methods";
import { accountRequest } from "@/lib/accountClient";

type SavedPayment = { acceptsVat: boolean; paymentMethods: PublicationPaymentMethod[] };
export default function ListingVatEditor({
  listing,
  onSaved,
}: {
  listing: { id: string; authorId?: string; acceptsVat?: unknown; paymentMethods?: unknown; paymentMethod?: unknown };
  onSaved: (value: SavedPayment) => void;
}) {
  const { user } = useAuth();
  const [checked, setChecked] = useState(acceptsVatPayment(listing));
  const [methods, setMethods] = useState(() => publicationPaymentMethods(listing));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const savedMethods = publicationPaymentMethods(listing).join(",");
  useEffect(() => {
    setChecked(acceptsVatPayment(listing));
    setMethods(publicationPaymentMethods(listing));
  }, [listing.id, listing.acceptsVat, savedMethods]);
  useEffect(() => {
    setMessage("");
  }, [listing.id]);
  if (!user || user.uid !== listing.authorId) return null;
  const unchanged = checked === acceptsVatPayment(listing) && methods.join(",") === savedMethods;
  async function save() {
    if (saving || unchanged) return;
    setSaving(true);
    setMessage("");
    try {
      const publication = { acceptsVat: checked, paymentMethods: methods };
      await accountRequest("/api/publications/edit", { kind: "listing", id: listing.id, publication });
      onSaved(publication);
      setMessage("Условия оплаты сохранены, объявление отправлено на повторную проверку");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Не получилось сохранить изменение");
    } finally {
      setSaving(false);
    }
  }
  return (
    <section className="my-5 rounded-[24px] border border-blue-100 bg-blue-50/40 p-4 sm:p-5">
      <h2 className="mb-4 text-lg font-extrabold text-gray-900">Условия оплаты</h2>
      <PaymentMethods
        value={methods}
        onChange={(value) => {
          setMethods(value);
          setMessage("");
        }}
        disabled={saving}
      />
      <VatPaymentOption
        checked={checked}
        onChange={(value) => {
          setChecked(value);
          setMessage("");
        }}
        disabled={saving}
      />
      <button
        type="button"
        onClick={() => void save()}
        disabled={saving || unchanged}
        className="rounded-xl bg-[#0057ff] px-4 py-3 text-sm font-bold text-white disabled:opacity-50"
      >
        {saving ? "Сохраняем…" : "Сохранить условия оплаты"}
      </button>
      {message ? (
        <p role="status" className="mt-3 text-sm text-gray-600">
          {message}
        </p>
      ) : null}
    </section>
  );
}
