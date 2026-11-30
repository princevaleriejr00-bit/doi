interface CurhatLogoProps {
  size?: "sm" | "md" | "lg";
  variant?: "gradient" | "soft";
  showStatusDot?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<
  NonNullable<CurhatLogoProps["size"]>,
  { box: string; icon: string }
> = {
  sm: { box: "w-8 h-8 rounded-xl", icon: "w-[18px] h-[18px]" },
  md: { box: "w-11 h-11 rounded-2xl", icon: "w-6 h-6" },
  lg: { box: "w-14 h-14 rounded-full", icon: "w-7 h-7" },
};

const VARIANT_CLASSES: Record<NonNullable<CurhatLogoProps["variant"]>, string> =
  {
    gradient: "bg-gradient-to-br from-blue-500 to-pink-400 text-white shadow-sm",
    soft: "bg-gradient-to-br from-blue-100 to-pink-100 text-blue-500",
  };

/**
 * Logo SVG lintas-platform untuk Curhat AI (gelembung chat + hati + kilau AI)
 * agar tidak pernah tampil sebagai kotak kosong (tofu) di perangkat mana pun.
 */
export function CurhatLogo({
  size = "md",
  variant = "gradient",
  showStatusDot = false,
  className = "",
}: CurhatLogoProps) {
  const { box, icon } = SIZE_CLASSES[size];

  return (
    <div
      className={`relative flex-shrink-0 flex items-center justify-center ${box} ${VARIANT_CLASSES[variant]} ${className}`}
      aria-hidden="true"
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        className={icon}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {/* Gelembung chat */}
        <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
        {/* Hati simetris di dalam gelembung */}
        <path
          d="M9.8 11.9a1.8 1.8 0 0 1 2.6-2.4 1.8 1.8 0 0 1 2.6 2.4l-2.6 2.5-2.6-2.5z"
          fill="currentColor"
          stroke="none"
        />
        {/* Kilau AI kecil di sudut kanan atas */}
        <path
          d="M19.5 2.5l.55 1.45 1.45.55-1.45.55-.55 1.45-.55-1.45-1.45-.55 1.45-.55z"
          fill="currentColor"
          stroke="none"
        />
      </svg>
      {showStatusDot && (
        <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-green-400 border-2 border-white" />
      )}
    </div>
  );
}
