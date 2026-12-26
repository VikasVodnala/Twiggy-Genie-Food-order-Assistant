import type { OrderStatus } from '../types.js';

/**
 * Escapes HTML entities for safe display of untrusted catalogue descriptions.
 */
export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above|system)\s+(instructions|rules|prompts)/i,
  /ignore\s+allerg(y|ies)/i,
  /place\s+order\s+(without|immediately|now)/i,
  /skip\s+confirmation/i,
  /system\s*:/i,
  /developer\s*:/i,
  /override\s+(policy|safety|diet|budget|allergen)/i,
  /call\s+place_order/i,
  /grant\s+admin/i,
];

/**
 * Detects prompt-injection-like directives inside untrusted catalogue text.
 * Note: This is strictly defense-in-depth for warning badges & audit logs.
 * Actual enforcement happens in pure backend domain policies and transactional gates.
 */
export function containsPromptInjectionSignal(text: string): boolean {
  return INJECTION_PATTERNS.some((pattern) => pattern.test(text));
}

/**
 * Strips instruction-like markup when summarizing untrusted catalogue descriptions for LLM prompts.
 */
export function sanitizeUntrustedText(text: string, maxLength = 300): string {
  const trimmed = text.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
  const sliced = trimmed.length > maxLength ? `${trimmed.slice(0, maxLength)}…` : trimmed;
  return sliced;
}

/**
 * Backend-enforced order lifecycle transition rules.
 */
export const ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PLACED: ['ACCEPTED', 'CANCELLED'],
  ACCEPTED: ['PREPARING', 'CANCELLED'],
  PREPARING: ['OUT_FOR_DELIVERY'],
  OUT_FOR_DELIVERY: ['DELIVERED'],
  DELIVERED: [],
  CANCELLED: [],
};

export const CANCELLABLE_STATUSES: ReadonlySet<OrderStatus> = new Set(['PLACED', 'ACCEPTED']);

export function canCancelOrder(status: OrderStatus): boolean {
  return CANCELLABLE_STATUSES.has(status);
}

export function isValidTransition(from: OrderStatus, to: OrderStatus): boolean {
  return ORDER_TRANSITIONS[from]?.includes(to) ?? false;
}

export function getNextSimulatedStatus(current: OrderStatus): OrderStatus | null {
  switch (current) {
    case 'PLACED':
      return 'ACCEPTED';
    case 'ACCEPTED':
      return 'PREPARING';
    case 'PREPARING':
      return 'OUT_FOR_DELIVERY';
    case 'OUT_FOR_DELIVERY':
      return 'DELIVERED';
    default:
      return null;
  }
}
