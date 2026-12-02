import { useState } from 'react';
import { UtensilsCrossed } from 'lucide-react';

interface DishVisualProps {
  src?: string;
  alt: string;
  className?: string;
  label?: string;
}

export function DishVisual({ src, alt, className = 'w-full h-44 object-cover', label }: DishVisualProps) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={`${className} bg-gradient-to-br from-[#1a1114] via-[#141418] to-[#0d0d10] border-b border-zinc-800/80 flex flex-col items-center justify-center p-4 text-center`}
      >
        <div className="w-10 h-10 rounded-full bg-red-600/15 border border-red-500/25 flex items-center justify-center mb-2">
          <UtensilsCrossed className="w-5 h-5 text-red-500" />
        </div>
        <span className="text-xs font-medium text-zinc-400 line-clamp-1">{label || alt}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
      loading="lazy"
    />
  );
}
