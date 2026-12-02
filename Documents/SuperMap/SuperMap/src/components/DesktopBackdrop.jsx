import './DesktopBackdrop.css'

/**
 * The desktop's own light, behind every window and icon: a night-ops aurora over a
 * faint tactical grid. Decorative only — it never takes a click.
 */
export default function DesktopBackdrop() {
  return (
    <div className="desktop-backdrop" aria-hidden="true">
      <span className="desktop-backdrop-aurora desktop-backdrop-aurora--emerald" />
      <span className="desktop-backdrop-aurora desktop-backdrop-aurora--teal" />
      <span className="desktop-backdrop-grid" />
      <span className="desktop-backdrop-sweep" />
    </div>
  )
}
