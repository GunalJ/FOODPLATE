import { useState } from 'react';
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { X, Mail, Lock, User as UserIcon, Phone, ArrowRight, ShieldCheck } from 'lucide-react';
import { auth, db, googleProvider } from '../lib/firebase';
import { triggerTransactionalEmail } from '../lib/orderService';
import type { UserRole } from '../types/foodplate';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccessToast: (msg: string) => void;
}

const ADMIN_EMAILS = ['gunaljayaprakash21@gmail.com', 'krithika08282008@gmail.com'];

export function AuthModal({ isOpen, onClose, onSuccessToast }: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'register' | 'reset'>('login');
  const [roleChoice, setRoleChoice] = useState<UserRole>('CUSTOMER');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  if (!isOpen) return null;

  async function ensureUserProfile(uid: string, userEmail: string, displayName: string, chosenRole: UserRole) {
    const userRef = doc(db, 'users', uid);
    const snap = await getDoc(userRef);
    const resolvedRole: UserRole = ADMIN_EMAILS.includes(userEmail.toLowerCase()) ? 'ADMIN' : chosenRole;

    if (!snap.exists()) {
      await setDoc(userRef, {
        uid,
        name: displayName || userEmail.split('@')[0] || 'FOODPLATE User',
        email: userEmail,
        phone: phone.trim() || '',
        role: resolvedRole,
        favoriteRestaurants: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (resolvedRole === 'DELIVERY_PARTNER') {
        await setDoc(doc(db, 'delivery_partners', uid), {
          id: uid,
          uid,
          name: displayName || userEmail.split('@')[0],
          vehicleType: 'BIKE',
          zone: 'Central Zone',
          isAvailable: true,
          totalDeliveries: 0,
          rating: 5.0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      if (auth.currentUser?.emailVerified) {
        const eventType = resolvedRole === 'RESTAURANT_OWNER' ? 'NEW_RESTAURANT' : 'NEW_CUSTOMER';
        await triggerTransactionalEmail({
          eventKey: `reg_${uid}`,
          eventType,
          recipientEmail: userEmail,
          recipientUserId: uid,
          notifyOwner: true,
          customerName: displayName || userEmail.split('@')[0],
          status: 'Welcome to FOODPLATE',
          summaryText: `New ${resolvedRole.replace(/_/g, ' ').toLowerCase()} account registered on FOODPLATE.`,
        });
      }
    }
  }

  async function handleGoogleSignIn() {
    setError(null);
    setInfoMsg(null);
    setLoading(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      await ensureUserProfile(
        cred.user.uid,
        cred.user.email || '',
        cred.user.displayName || 'FOODPLATE Guest',
        roleChoice
      );
      onSuccessToast(`Signed in as ${cred.user.displayName || cred.user.email}`);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed');
    } finally {
      setLoading(false);
    }
  }

  async function handleEmailSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfoMsg(null);
    setLoading(true);

    try {
      if (mode === 'reset') {
        await sendPasswordResetEmail(auth, email.trim());
        setInfoMsg('Password reset link sent to your email address.');
        setLoading(false);
        return;
      }

      if (mode === 'register') {
        if (!name.trim()) {
          throw new Error('Please enter your full name.');
        }
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        await updateProfile(cred.user, { displayName: name.trim() });
        await sendEmailVerification(cred.user);
        setInfoMsg(
          'Account created! Please check your inbox and click the verification link before placing orders, or sign in with Google for instant verified access.'
        );
        onSuccessToast('Verification email dispatched.');
        setLoading(false);
        return;
      }

      const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
      if (cred.user.emailVerified) {
        await ensureUserProfile(
          cred.user.uid,
          cred.user.email || email.trim(),
          cred.user.displayName || email.trim().split('@')[0],
          roleChoice
        );
        onSuccessToast(`Welcome back, ${cred.user.displayName || cred.user.email}`);
        onClose();
      } else {
        setInfoMsg('Please verify your email address (check your inbox) to unlock protected writes.');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Authentication failed';
      if (msg.includes('auth/operation-not-allowed')) {
        setError(
          'Email/Password sign-in is not yet enabled in Firebase Console (Authentication -> Sign-in method -> Email/Password). Use Google Sign-In below for instant access.'
        );
      } else {
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
      <div className="w-full max-w-md bg-[#141418] border border-zinc-800 rounded-2xl overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between px-6 py-5 border-b border-zinc-800">
          <div>
            <h2 className="font-display text-xl font-bold text-white">
              {mode === 'login' ? 'Sign in to FOODPLATE' : mode === 'register' ? 'Create Account' : 'Reset Password'}
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">Your Cravings, Delivered Fresh.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close authentication dialog"
            className="p-2 text-zinc-400 hover:text-white rounded-lg hover:bg-zinc-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {mode !== 'reset' && (
            <div className="space-y-2">
              <label className="block text-xs font-medium text-zinc-400">Select Account Workspace</label>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'CUSTOMER', label: 'Customer' },
                    { id: 'RESTAURANT_OWNER', label: 'Restaurant' },
                    { id: 'DELIVERY_PARTNER', label: 'Delivery' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setRoleChoice(item.id)}
                    className={`px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                      roleChoice === item.id
                        ? 'bg-red-600 border-red-500 text-white'
                        : 'bg-[#1b1b21] border-zinc-800 text-zinc-300 hover:border-zinc-700'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-zinc-500 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-red-500 shrink-0" />
                Project owner email automatically unlocks Admin privileges.
              </p>
            </div>
          )}

          <button
            type="button"
            disabled={loading}
            onClick={handleGoogleSignIn}
            className="w-full flex items-center justify-center gap-3 px-4 py-3 bg-white hover:bg-zinc-100 text-zinc-950 font-semibold text-sm rounded-xl transition-colors disabled:opacity-60"
          >
            <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#EA4335"
                d="M12 5c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 1.49 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.91 6.16-4.91z"
              />
              <path
                fill="#4285F4"
                d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58l3.88 3.01c2.27-2.09 3.54-5.17 3.54-8.83z"
              />
              <path
                fill="#FBBC05"
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
              />
              <path
                fill="#34A853"
                d="M12 23c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.01c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96l-3.66 2.84C3.99 20.53 7.7 23 12 23z"
              />
            </svg>
            Continue with Google
          </button>

          <div className="flex items-center gap-3">
            <div className="h-px flex-1 bg-zinc-800" />
            <span className="text-xs text-zinc-500">or use email</span>
            <div className="h-px flex-1 bg-zinc-800" />
          </div>

          {error && (
            <div className="p-3 rounded-lg bg-red-950/60 border border-red-800/70 text-xs text-red-200 leading-relaxed">
              {error}
            </div>
          )}

          {infoMsg && (
            <div className="p-3 rounded-lg bg-zinc-900 border border-zinc-700 text-xs text-zinc-200 leading-relaxed">
              {infoMsg}
            </div>
          )}

          <form onSubmit={handleEmailSubmit} className="space-y-3.5">
            {mode === 'register' && (
              <>
                <div className="relative">
                  <UserIcon className="w-4 h-4 text-zinc-500 absolute left-3.5 top-3.5" />
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Full Name"
                    className="w-full pl-10 pr-4 py-2.5 bg-[#09090B] border border-zinc-800 rounded-xl text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-red-500"
                  />
                </div>
                <div className="relative">
                  <Phone className="w-4 h-4 text-zinc-500 absolute left-3.5 top-3.5" />
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="Phone Number (e.g. +91 9876543210)"
                    className="w-full pl-10 pr-4 py-2.5 bg-[#09090B] border border-zinc-800 rounded-xl text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-red-500"
                  />
                </div>
              </>
            )}

            <div className="relative">
              <Mail className="w-4 h-4 text-zinc-500 absolute left-3.5 top-3.5" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email address"
                className="w-full pl-10 pr-4 py-2.5 bg-[#09090B] border border-zinc-800 rounded-xl text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-red-500"
              />
            </div>

            {mode !== 'reset' && (
              <div className="relative">
                <Lock className="w-4 h-4 text-zinc-500 absolute left-3.5 top-3.5" />
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Password (min 6 characters)"
                  className="w-full pl-10 pr-4 py-2.5 bg-[#09090B] border border-zinc-800 rounded-xl text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-red-500"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full flex items-center justify-center gap-2 py-3 px-4 bg-red-600 hover:bg-red-500 text-white text-sm font-semibold rounded-xl transition-colors disabled:opacity-60"
            >
              {loading
                ? 'Please wait...'
                : mode === 'login'
                  ? 'Sign In'
                  : mode === 'register'
                    ? 'Create Account'
                    : 'Send Reset Link'}
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          <div className="flex items-center justify-between text-xs text-zinc-400 pt-1">
            {mode === 'login' ? (
              <>
                <button type="button" onClick={() => setMode('register')} className="hover:text-white transition-colors">
                  New to FOODPLATE? Register
                </button>
                <button type="button" onClick={() => setMode('reset')} className="hover:text-red-400 transition-colors">
                  Forgot password?
                </button>
              </>
            ) : (
              <button type="button" onClick={() => setMode('login')} className="hover:text-white transition-colors">
                Back to Sign In
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
