import { AlertTriangle, Flame, Leaf, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { AllergenDataStatus, SpiceLevel } from '../lib/types';

export function DietaryBadge({
  isVeg,
  containsEgg,
  isJainFriendly,
}: {
  isVeg: boolean;
  containsEgg?: boolean;
  isJainFriendly?: boolean | null;
}) {
  if (containsEgg) {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-[#D49B2A]/40 bg-[#FEF6E6] px-1.5 py-0.5 text-[11px] font-semibold tracking-wide text-[#9A630E]">
        <span className="h-2 w-2 rounded-full bg-[#B7791F]" aria-hidden />
        EGG
      </span>
    );
  }
  if (!isVeg) {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-[#C93636]/30 bg-[#FDECEC] px-1.5 py-0.5 text-[11px] font-semibold tracking-wide text-[#B42A2A]">
        <span className="h-2 w-2 rounded-sm bg-[#C93636]" aria-hidden />
        NON-VEG
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="inline-flex items-center gap-1 rounded-md border border-[#218653]/30 bg-[#EBF7F0] px-1.5 py-0.5 text-[11px] font-semibold tracking-wide text-[#196B42]">
        <span className="h-2 w-2 rounded-full bg-[#218653]" aria-hidden />
        VEG
      </span>
      {isJainFriendly === true && (
        <span className="inline-flex items-center gap-0.5 rounded-md border border-[#218653]/35 bg-[#F2FBF6] px-1.5 py-0.5 text-[11px] font-semibold text-[#196B42]">
          <Leaf className="h-3 w-3" aria-hidden />
          JAIN
        </span>
      )}
    </span>
  );
}

export function SpiceBadge({ level }: { level: SpiceLevel }) {
  const styles =
    level === 'hot'
      ? 'bg-[#FFF0E9] text-[#C9431B] border-[#F05A28]/25'
      : level === 'medium'
        ? 'bg-[#FEF6E6] text-[#9A630E] border-[#B7791F]/25'
        : 'bg-[#F3F4F6] text-[#4B5563] border-[#E5E7EB]';
  return (
    <span className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium uppercase ${styles}`}>
      <Flame className="h-3 w-3" aria-hidden />
      SPICE: {level}
    </span>
  );
}

export function AllergenNotice({
  contains,
  mayContain,
  status,
  compact = false,
}: {
  contains: string[];
  mayContain: string[];
  status: AllergenDataStatus;
  compact?: boolean;
}) {
  if (status === 'unknown') {
    return (
      <div
        className={`inline-flex items-center gap-1 rounded-md border border-[#B7791F]/35 bg-[#FFF8EB] px-2 py-0.5 text-[11px] font-semibold text-[#925C0D] ${
          compact ? '' : 'w-full'
        }`}
      >
        <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden />
        <span>ALLERGEN INFO UNAVAILABLE</span>
      </div>
    );
  }

  if (contains.length === 0 && mayContain.length === 0) {
    if (compact) return null;
    return (
      <div className="inline-flex items-center gap-1 rounded-md border border-[#218653]/25 bg-[#F2FBF6] px-2 py-0.5 text-[11px] font-medium text-[#196B42]">
        <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden />
        <span>Verified: no listed major allergens</span>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap gap-1">
      {contains.length > 0 && (
        <span className="inline-flex items-center gap-1 rounded-md border border-[#C93636]/25 bg-[#FEF1F1] px-1.5 py-0.5 text-[11px] font-semibold uppercase text-[#A92626]">
          <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden />
          CONTAINS {contains.join(', ')}
        </span>
      )}
      {mayContain.length > 0 && (
        <span className="inline-flex items-center gap-1 rounded-md border border-[#B7791F]/30 bg-[#FFF8EB] px-1.5 py-0.5 text-[11px] font-semibold uppercase text-[#925C0D]">
          <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden />
          MAY CONTAIN {mayContain.join(', ')}
        </span>
      )}
    </div>
  );
}
