import Link from 'next/link';
import Image from 'next/image';

interface LogoProps {
  className?: string;
  showText?: boolean;
  /** Light lettering for dark backgrounds. */
  tone?: 'dark' | 'light';
  linked?: boolean;
}

export default function Logo({
  className = 'h-10 w-auto',
  showText = true,
  tone = 'dark',
  linked = true,
}: LogoProps) {
  const inner = (
    <span className="flex items-center gap-2.5">
      <Image
        src="/logo-krishnas-bliss.png"
        alt="Krishna's Bliss"
        width={200}
        height={200}
        className={className}
        priority
      />
      {showText && (
        <Image
          src={tone === 'light' ? '/brand/wordmark-light.png' : '/brand/wordmark.png'}
          alt=""
          width={900}
          height={241}
          className="h-10 w-auto"
        />
      )}
    </span>
  );

  if (!linked) return inner;
  return <Link href="/" aria-label="Krishna's Bliss — home">{inner}</Link>;
}
