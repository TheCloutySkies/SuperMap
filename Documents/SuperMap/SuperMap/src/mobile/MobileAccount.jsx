import AccountWorkspace from '../features/accounts/AccountWorkspace'
import { AuthPanel, useSuperMapAccount } from '../features/accounts/SuperMapAccounts'

/**
 * The account page on a phone.
 *
 * Signed in, it is the same workspace tabs the desktop has. Signed out, it is
 * the sign-in card itself: the phone shell has no Start menu to open that card
 * from, so the Account tab has to be the door. That is also what makes signing
 * out visible — the workspace it leaves is replaced by this card instead of a
 * blank profile with a Sign out button.
 */
export default function MobileAccount() {
  const { user, authReady } = useSuperMapAccount()

  if (!authReady) {
    return (
      <div className="mob-account mob-account--wait">
        <p className="mob-card-text">Checking your account…</p>
      </div>
    )
  }

  if (!user) {
    return (
      <div className="mob-account mob-account--signin">
        <AuthPanel />
        <p className="mob-account-note">
          An account keeps your name, messages and vault. The map, the feeds and the
          bulletin stay readable without one.
        </p>
      </div>
    )
  }

  return (
    <div className="mob-account">
      <AccountWorkspace />
    </div>
  )
}
