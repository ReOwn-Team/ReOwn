"use client";
import { useCallback, useEffect, useState } from "react";
import { getOrder, listOrders, type ApiOrder } from "./client";

type Load<T> = {
  data: T | null;
  loading: boolean;
  error: string;
  reload: () => void;
  set: (value: T) => void;
};

function useLoad<T>(fetcher: () => Promise<T>, key: string): Load<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let active = true;
    fetcher()
      .then((value) => {
        if (!active) return;
        setData(value);
        setError("");
      })
      .catch((cause: unknown) => {
        if (active)
          setError(cause instanceof Error ? cause.message : "Chưa tải được dữ liệu.");
      })
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tick]);
  return {
    data,
    loading,
    error,
    reload: useCallback(() => setTick((value) => value + 1), []),
    set: setData,
  };
}

export const useOrders = (role: "buyer" | "seller") =>
  useLoad<ApiOrder[]>(() => listOrders(role), `orders:${role}`);
export const useOrder = (id: string) =>
  useLoad<ApiOrder>(() => getOrder(id), `order:${id}`);
