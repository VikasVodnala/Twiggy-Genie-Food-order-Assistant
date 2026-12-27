
import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { ApiError, api, getStoredToken, setStoredToken } from '../lib/api';
import type { AuthContextData, CartView, OrderPreview, OrderView } from '../lib/types';

interface ToastItem {
  id: string;
  message: string;
  tone: 'success' | 'error' | 'info';
}

interface AppContextValue {
  auth: AuthContextData | null;
  loadingAuth: boolean;
  cart: CartView | null;
  activeOrder: OrderView | null;
  cartDrawerOpen: boolean;
  setCartDrawerOpen: (open: boolean) => void;
  preview: OrderPreview | null;
  setPreview: (p: OrderPreview | null) => void;
  selectedCity: string;
  setSelectedCity: (city: string) => void;
  setSession: (token: string, authData: AuthContextData) => Promise<void>;
  refreshAuth: () => Promise<void>;
  refreshCart: () => Promise<void>;
  refreshActiveOrder: () => Promise<void>;
  logout: () => Promise<void>;
  addToCart: (dishId: string, quantity?: number) => Promise<boolean>;
  updateCartQty: (itemId: string, quantity: number) => Promise<void>;
  removeCartItem: (itemId: string) => Promise<void>;
  clearCart: () => Promise<void>;
  toast: (message: string, tone?: ToastItem['tone']) => void;
  toasts: ToastItem[];
  dismissToast: (id: string) => void;
  replacePrompt: { dishId: string; quantity: number; currentRestaurant: string } | null;
  confirmReplaceRestaurant: () => Promise<void>;
  cancelReplaceRestaurant: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [auth, setAuth] = useState<AuthContextData | null>(null);
  const [loadingAuth, setLoadingAuth] = useState(true);
  const [cart, setCart] = useState<CartView | null>(null);
  const [activeOrder, setActiveOrder] = useState<OrderView | null>(null);
  const [cartDrawerOpen, setCartDrawerOpen] = useState(false);
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [selectedCity, setSelectedCity] = useState('Hyderabad');
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [replacePrompt, setReplacePrompt] = useState<{
    dishId: string;
    quantity: number;
    currentRestaurant: string;
  } | null>(null);

  const toast = useCallback((message: string, tone: ToastItem['tone'] = 'info') => {
    const id = Math.random().toString(36).slice(2);
    setToasts((prev) => [...prev.slice(-2), { id, message, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const refreshCart = useCallback(async () => {
    if (!getStoredToken()) {
      setCart(null);
      return;
    }

    try {
      const c = await api.getCart();
      setCart(c);
    } catch {
      // Ignore unauthenticated or temporary errors.
    }
  }, []);

  const refreshActiveOrder = useCallback(async () => {
    if (!getStoredToken()) {
      setActiveOrder(null);
      return;
    }

    try {
      const response = await api.listOrders() as { orders: OrderView[] };
      const orders = response.orders ?? [];

      const active = orders.find((o: OrderView) =>
        ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY'].includes(o.status)
      );

      setActiveOrder(active ?? null);
    } catch {
      // Ignore temporary errors.
    }
  }, []);

  const refreshAuth = useCallback(async () => {
    if (!getStoredToken()) {
      setAuth(null);
      setCart(null);
      setActiveOrder(null);
      setLoadingAuth(false);
      return;
    }

    try {
      const data = await api.me();
      setAuth(data);
      setSelectedCity(data.profile.city);
      await Promise.all([refreshCart(), refreshActiveOrder()]);
    } catch {
      setStoredToken(null);
      setAuth(null);
      setCart(null);
      setActiveOrder(null);
    } finally {
      setLoadingAuth(false);
    }
  }, [refreshCart, refreshActiveOrder]);

  useEffect(() => {
    void refreshAuth();
  }, [refreshAuth]);

  useEffect(() => {
    if (!activeOrder) return;

    const timer = setInterval(() => {
      void refreshActiveOrder();
    }, 8000);

    return () => clearInterval(timer);
  }, [activeOrder, refreshActiveOrder]);

  const setSession = useCallback(
    async (token: string, authData: AuthContextData) => {
      setStoredToken(token);
      setAuth(authData);
      setSelectedCity(authData.profile.city);
      await Promise.all([refreshCart(), refreshActiveOrder()]);
    },
    [refreshCart, refreshActiveOrder]
  );

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // Ignore logout request errors.
    }

    setStoredToken(null);
    setAuth(null);
    setCart(null);
    setActiveOrder(null);
    setPreview(null);
    toast('Signed out successfully.', 'info');
  }, [toast]);

  const addToCart = useCallback(
    async (dishId: string, quantity = 1): Promise<boolean> => {
      if (!auth) {
        toast('Please sign in first to add items to your cart.', 'error');
        return false;
      }

      try {
        const nextCart = await api.addToCart(dishId, quantity, false);
        setCart(nextCart);
        setPreview(null);
        toast('Added to shared cart.', 'success');
        return true;
      } catch (err) {
        if (err instanceof ApiError && err.code === 'DIFFERENT_RESTAURANT') {
          const details =
            (err.details as { current_restaurant_name?: string } | undefined) ?? {};

          setReplacePrompt({
            dishId,
            quantity,
            currentRestaurant: details.current_restaurant_name ?? 'another restaurant',
          });

          return false;
        }

        toast(err instanceof Error ? err.message : 'Unable to add item.', 'error');
        return false;
      }
    },
    [auth, toast]
  );

  const confirmReplaceRestaurant = useCallback(async () => {
    if (!replacePrompt) return;

    try {
      const nextCart = await api.addToCart(
        replacePrompt.dishId,
        replacePrompt.quantity,
        true
      );

      setCart(nextCart);
      setPreview(null);
      setReplacePrompt(null);
      toast('Cart replaced with new restaurant item.', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Unable to replace cart.', 'error');
    }
  }, [replacePrompt, toast]);

  const cancelReplaceRestaurant = useCallback(() => {
    setReplacePrompt(null);
  }, []);

  const updateCartQty = useCallback(
    async (itemId: string, quantity: number) => {
      try {
        const nextCart = await api.updateCartItem(itemId, quantity);
        setCart(nextCart);
        setPreview(null);
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Could not update quantity.', 'error');
      }
    },
    [toast]
  );

  const removeCartItem = useCallback(
    async (itemId: string) => {
      try {
        const nextCart = await api.removeCartItem(itemId);
        setCart(nextCart);
        setPreview(null);
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Could not remove item.', 'error');
      }
    },
    [toast]
  );

  const clearCart = useCallback(async () => {
    try {
      const nextCart = await api.clearCart();
      setCart(nextCart);
      setPreview(null);
      toast('Cart cleared.', 'info');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not clear cart.', 'error');
    }
  }, [toast]);

  return (
    <AppContext.Provider
      value={{
        auth,
        loadingAuth,
        cart,
        activeOrder,
        cartDrawerOpen,
        setCartDrawerOpen,
        preview,
        setPreview,
        selectedCity,
        setSelectedCity,
        setSession,
        refreshAuth,
        refreshCart,
        refreshActiveOrder,
        logout,
        addToCart,
        updateCartQty,
        removeCartItem,
        clearCart,
        toast,
        toasts,
        dismissToast,
        replacePrompt,
        confirmReplaceRestaurant,
        cancelReplaceRestaurant,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);

  if (!ctx) {
    throw new Error('useApp must be used inside AppProvider');
  }

  return ctx;
}
