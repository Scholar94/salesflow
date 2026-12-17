import React, { useState } from 'react';
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'firebase/auth';
import { ArrowRight, Building2, CheckCircle2, KeyRound, Play, ShieldCheck } from 'lucide-react';
import {
  ALL_APP_MODULES,
  BUSINESS_CATEGORIES,
  PACKAGE_TIERS,
  SUPPORTED_CURRENCIES,
} from '../constants/erp';
import { auth, googleProvider } from '../database/firebase';
import { useAppStore } from '../store/useAppStore';
import { PackageTier } from '../types/erp';

export const AuthAndOnboardingScreen: React.FC<{ forceOnboarding?: boolean; onCancelOnboarding?: () => void }> = ({
  forceOnboarding = false,
  onCancelOnboarding,
}) => {
  const {
    firebaseUser,
    activeTenant,
    enterDemoMode,
    createBusinessTenant,
    joinBusinessByInvite,
    initAuthSession,
  } = useAppStore();

  const [authTab, setAuthTab] = useState<'signin' | 'register' | 'reset'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);

  // Onboarding wizard state
  const [onboardMode, setOnboardMode] = useState<'create' | 'join'>('create');
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [bizName, setBizName] = useState('');
  const [bizCategory, setBizCategory] = useState('Retail');
  const [currency, setCurrency] = useState('NGN');
  const [country, setCountry] = useState('Nigeria');
  const [timezone, setTimezone] = useState('Africa/Lagos');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [bizEmail, setBizEmail] = useState('');
  const [primaryColor, setPrimaryColor] = useState('#246BFD');
  const [packageTier, setPackageTier] = useState<PackageTier>('enterprise');
  const [inviteCode, setInviteCode] = useState('');

  const handleGoogleLogin = async () => {
    setError('');
    setLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setLoading(true);
    try {
      if (authTab === 'signin') {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      } else if (authTab === 'register') {
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        if (fullName.trim()) {
          await updateProfile(cred.user, { displayName: fullName.trim() });
        }
        await sendEmailVerification(cred.user);
        setNotice('Account created. Verification email sent — please verify your email to enable cloud sync.');
      } else {
        await sendPasswordResetEmail(auth, email.trim());
        setNotice('Password recovery email sent. Check your inbox.');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Authentication error.';
      if (msg.includes('operation-not-allowed')) {
        setError('Email/Password sign-in is not enabled in Firebase Console yet. Please use Google Sign-In or enable Email/Password in Firebase Auth.');
      } else {
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleCreateBusiness = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bizName.trim()) {
      setError('Business name is required.');
      return;
    }
    setError('');
    setLoading(true);
    try {
      await createBusinessTenant({
        name: bizName,
        category: bizCategory,
        baseCurrency: currency,
        country,
        timezone,
        packageTier,
        address,
        phone,
        email: bizEmail,
        primaryColor,
        enabledModules: [...ALL_APP_MODULES],
      });
      if (onCancelOnboarding) onCancelOnboarding();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create business workspace.');
    } finally {
      setLoading(false);
    }
  };

  const handleJoinInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await joinBusinessByInvite(inviteCode);
      if (onCancelOnboarding) onCancelOnboarding();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to accept invitation.');
    } finally {
      setLoading(false);
    }
  };

  const showOnboarding = Boolean(firebaseUser && (!activeTenant || forceOnboarding));

  if (showOnboarding && firebaseUser) {
    return (
      <div className="min-h-screen bg-[#F3F6FA] dark:bg-[#101827] flex items-center justify-center p-4 sm:p-8">
        <div className="w-full max-w-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 sm:p-10">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-6">
            <div>
              <p className="text-xs font-medium text-[#246BFD]">
                Workspace Onboarding · Signed in as {firebaseUser.email}
              </p>
              <h1 className="mt-1 text-2xl font-bold text-[#10213D] dark:text-white">
                Set Up Your Business Workspace
              </h1>
            </div>
            <div className="flex items-center gap-3">
              {onCancelOnboarding && (
                <button
                  onClick={onCancelOnboarding}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                >
                  Back to Workspace
                </button>
              )}
              <button
                onClick={() => signOut(auth)}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Sign Out
              </button>
            </div>
          </div>

          {!firebaseUser.emailVerified && (
            <div className="mt-5 p-4 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-sm text-amber-800 dark:text-amber-200 flex items-center justify-between gap-3">
              <span>Please verify your email address to synchronize records across devices.</span>
              <button
                onClick={() => firebaseUser.reload().then(() => initAuthSession(auth.currentUser))}
                className="px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-medium whitespace-nowrap"
              >
                I Verified
              </button>
            </div>
          )}

          <div className="mt-6 flex items-center gap-2 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg w-fit">
            <button
              type="button"
              onClick={() => setOnboardMode('create')}
              className={`px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                onboardMode === 'create'
                  ? 'bg-white dark:bg-slate-900 text-[#10213D] dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Create New Business
            </button>
            <button
              type="button"
              onClick={() => setOnboardMode('join')}
              className={`px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                onboardMode === 'join'
                  ? 'bg-white dark:bg-slate-900 text-[#10213D] dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Join via Invitation
            </button>
          </div>

          {error && (
            <div className="mt-4 p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {onboardMode === 'join' ? (
            <form onSubmit={handleJoinInvite} className="mt-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Invitation Code
                </label>
                <input
                  type="text"
                  required
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value)}
                  placeholder="Enter invitation ID provided by your business admin"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-[#10213D] dark:text-white"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="inline-flex items-center gap-2 rounded-lg bg-[#246BFD] px-5 py-2.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                <KeyRound className="w-4 h-4" />
                {loading ? 'Verifying...' : 'Join Business Workspace'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleCreateBusiness} className="mt-6 space-y-6">
              <div className="flex items-center gap-4 text-xs text-slate-500 dark:text-slate-400">
                <span className={step === 1 ? 'font-semibold text-[#246BFD]' : ''}>
                  01. Business Identity
                </span>
                <span>·</span>
                <span className={step === 2 ? 'font-semibold text-[#246BFD]' : ''}>
                  02. Region & Currency
                </span>
                <span>·</span>
                <span className={step === 3 ? 'font-semibold text-[#246BFD]' : ''}>
                  03. Feature Package
                </span>
              </div>

              {step === 1 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Business / Organization Name
                    </label>
                    <input
                      type="text"
                      required
                      value={bizName}
                      onChange={(e) => setBizName(e.target.value)}
                      placeholder="e.g. Horizon Mart & Distribution Ltd"
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm text-[#10213D] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Industry Category
                    </label>
                    <select
                      value={bizCategory}
                      onChange={(e) => setBizCategory(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-[#10213D] dark:text-white"
                    >
                      {BUSINESS_CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Brand Accent Color
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={primaryColor}
                        onChange={(e) => setPrimaryColor(e.target.value)}
                        className="h-9 w-12 rounded border border-slate-200 dark:border-slate-700 bg-transparent cursor-pointer"
                      />
                      <span className="text-xs font-mono text-slate-600 dark:text-slate-300">
                        {primaryColor}
                      </span>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Business Phone
                    </label>
                    <input
                      type="text"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+234 800 000 0000"
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm text-[#10213D] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Business Email
                    </label>
                    <input
                      type="email"
                      value={bizEmail}
                      onChange={(e) => setBizEmail(e.target.value)}
                      placeholder="hello@company.com"
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm text-[#10213D] dark:text-white"
                    />
                  </div>
                  <div className="sm:col-span-2 flex justify-end">
                    <button
                      type="button"
                      onClick={() => setStep(2)}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#246BFD] px-5 py-2 text-sm font-medium text-white"
                    >
                      Continue <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}

              {step === 2 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Base Currency
                    </label>
                    <select
                      value={currency}
                      onChange={(e) => setCurrency(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-[#10213D] dark:text-white"
                    >
                      {SUPPORTED_CURRENCIES.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.code} ({c.symbol}) — {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Country
                    </label>
                    <input
                      type="text"
                      value={country}
                      onChange={(e) => setCountry(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm text-[#10213D] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Time Zone
                    </label>
                    <input
                      type="text"
                      value={timezone}
                      onChange={(e) => setTimezone(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm text-[#10213D] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Headquarters Address
                    </label>
                    <input
                      type="text"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="Street, City"
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm text-[#10213D] dark:text-white"
                    />
                  </div>
                  <div className="sm:col-span-2 flex justify-between">
                    <button
                      type="button"
                      onClick={() => setStep(1)}
                      className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                    >
                      Back
                    </button>
                    <button
                      type="button"
                      onClick={() => setStep(3)}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#246BFD] px-5 py-2 text-sm font-medium text-white"
                    >
                      Continue <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}

              {step === 3 && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {(Object.keys(PACKAGE_TIERS) as PackageTier[]).map((tierKey) => {
                      const tier = PACKAGE_TIERS[tierKey];
                      const selected = packageTier === tierKey;
                      return (
                        <button
                          key={tierKey}
                          type="button"
                          onClick={() => setPackageTier(tierKey)}
                          className={`text-left p-4 rounded-xl border transition-colors ${
                            selected
                              ? 'border-[#246BFD] bg-blue-50/50 dark:bg-blue-950/20'
                              : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-sm text-[#10213D] dark:text-white">
                              {tier.label}
                            </span>
                            {selected && <CheckCircle2 className="w-4 h-4 text-[#246BFD]" />}
                          </div>
                          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                            {tier.audience}
                          </p>
                          <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">
                            {tier.description}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex justify-between pt-2">
                    <button
                      type="button"
                      onClick={() => setStep(2)}
                      className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                    >
                      Back
                    </button>
                    <button
                      type="submit"
                      disabled={loading}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#15B88A] px-6 py-2.5 text-sm font-semibold text-white hover:bg-emerald-600 disabled:opacity-50"
                    >
                      <Building2 className="w-4 h-4" />
                      {loading ? 'Creating Workspace...' : 'Launch Business Workspace'}
                    </button>
                  </div>
                </div>
              )}
            </form>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F3F6FA] dark:bg-[#101827] flex flex-col lg:flex-row">
      {/* Left Brand Column */}
      <div className="lg:w-5/12 bg-[#10213D] text-white p-8 sm:p-12 flex flex-col justify-between">
        <div>
          <div className="flex items-center gap-3">
            <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="SALESFLOW 360" className="w-10 h-10 rounded-lg" />
            <span className="text-xl font-bold tracking-tight font-display">SALESFLOW 360</span>
          </div>
          <h1 className="mt-10 text-3xl sm:text-4xl font-bold leading-tight text-balance">
            One Platform. Every Sale. Every Customer. Every Business.
          </h1>
          <p className="mt-4 text-sm text-slate-300 leading-relaxed max-w-md">
            International multi-tenant CRM, high-speed offline POS, inventory ledger, double-entry accounting, multi-branch operations, and e-commerce storefront — built on zero-cost open infrastructure.
          </p>
        </div>

        <div className="mt-12 space-y-4 border-t border-white/10 pt-6 text-xs text-slate-300">
          <div className="flex items-start gap-3">
            <ShieldCheck className="w-4 h-4 text-[#15B88A] shrink-0 mt-0.5" />
            <span>Strict tenant isolation, role-based access, and auditable double-entry financial records.</span>
          </div>
          <div className="flex items-start gap-3">
            <Building2 className="w-4 h-4 text-[#246BFD] shrink-0 mt-0.5" />
            <span>Works offline on Windows, macOS, Android, and iOS with automatic conflict-safe cloud sync.</span>
          </div>
        </div>
      </div>

      {/* Right Auth Column */}
      <div className="flex-1 flex items-center justify-center p-6 sm:p-12">
        <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 sm:p-8">
          <h2 className="text-xl font-bold text-[#10213D] dark:text-white">
            Access Your Workspace
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Sign in to manage your live business or explore the isolated demonstration environment.
          </p>

          <div className="mt-6 space-y-3">
            <button
              type="button"
              onClick={handleGoogleLogin}
              disabled={loading}
              className="w-full flex items-center justify-center gap-3 rounded-lg bg-[#246BFD] px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 transition-colors disabled:opacity-50"
            >
              Sign in with Google
            </button>

            <button
              type="button"
              onClick={enterDemoMode}
              className="w-full flex items-center justify-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-4 py-2.5 text-sm font-medium text-[#10213D] dark:text-white hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
            >
              <Play className="w-4 h-4 text-[#15B88A]" />
              Explore Interactive Demo Mode
            </button>
          </div>

          <div className="my-6 flex items-center gap-3 text-xs text-slate-400">
            <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
            <span>or email credentials</span>
            <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg mb-4">
            {(['signin', 'register', 'reset'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => {
                  setAuthTab(tab);
                  setError('');
                  setNotice('');
                }}
                className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  authTab === tab
                    ? 'bg-white dark:bg-slate-900 text-[#10213D] dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {tab === 'signin' ? 'Sign In' : tab === 'register' ? 'Register' : 'Recover'}
              </button>
            ))}
          </div>

          {error && (
            <div className="mb-3 p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}
          {notice && (
            <div className="mb-3 p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">
              {notice}
            </div>
          )}

          <form onSubmit={handleEmailAuth} className="space-y-3">
            {authTab === 'register' && (
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Full Name"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm text-[#10213D] dark:text-white"
              />
            )}
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Email Address"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm text-[#10213D] dark:text-white"
            />
            {authTab !== 'reset' && (
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm text-[#10213D] dark:text-white"
              />
            )}
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg bg-[#10213D] dark:bg-slate-800 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 dark:hover:bg-slate-700 transition-colors disabled:opacity-50"
            >
              {authTab === 'signin'
                ? 'Sign In with Email'
                : authTab === 'register'
                  ? 'Create Account'
                  : 'Send Recovery Email'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
