/**
 * Corner brackets in the accent colour around a drop target, like a scanner's
 * viewfinder. `locked` draws the brackets in, for "let go to drop it".
 */
export function Viewfinder({
  locked = false,
  className = '',
  children,
}: {
  locked?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={`viewfinder ${className}`} data-locked={locked || undefined}>
      <span aria-hidden="true" className="vf-corner vf-tl" />
      <span aria-hidden="true" className="vf-corner vf-tr" />
      <span aria-hidden="true" className="vf-corner vf-bl" />
      <span aria-hidden="true" className="vf-corner vf-br" />
      {children}
    </div>
  );
}
