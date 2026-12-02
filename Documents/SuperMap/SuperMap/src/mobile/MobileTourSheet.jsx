/**
 * The two Batman Mode tours, written out on a phone.
 *
 * The desktop spotlights one control and puts a card beside it. A phone has no
 * room for the spotlight, so the same steps read as a list in a sheet — and they
 * are the same steps: `tourSteps.js` says what each one says, so the two
 * cannot drift apart. The sheet is opened by a button, never by itself, and a
 * phone reading it does not mark the desktop's tour as seen.
 */
import { stepsFor } from '../features/batman/tourSteps'
import { useSheetBack } from '../lib/sheetBack'

export default function MobileTourSheet({ tour, onClose }) {
  const steps = stepsFor(tour)
  // The hook hands back both doors; a tap needs the one that pops history.
  const { close } = useSheetBack(true, onClose)

  return (
    <div className="mob-sheet-backdrop" role="presentation" onClick={close}>
      <div
        className="mob-sheet"
        role="dialog"
        aria-label={tour === 'case' ? 'First case tour' : 'Overview tour'}
        onClick={(event) => event.stopPropagation()}
      >
        <p className="mob-sheet-title">
          {tour === 'case' ? 'Your first case, step by step' : 'The Overview, step by step'}
        </p>
        <ol className="mob-tour-steps">
          {steps.map((step) => (
            <li key={step.id}>
              <strong>{step.title}</strong>
              <p className="mob-card-text">{step.text}</p>
            </li>
          ))}
        </ol>
        <button type="button" className="mob-row mob-row--quiet" onClick={close}>Done</button>
      </div>
    </div>
  )
}
