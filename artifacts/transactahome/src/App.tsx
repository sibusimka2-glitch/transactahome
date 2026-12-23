import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';
import { Route, Switch, Router as WouterRouter, Redirect } from 'wouter';
import { AuthProvider } from '@/hooks/use-auth';
import { ModeProvider } from '@/hooks/use-mode';
import { AppLayout } from '@/components/layout/AppLayout';

// Pages
import HomePage from '@/pages/Home';
import LoginPage from '@/pages/Login';
import RegisterPage from '@/pages/Register';
import Dashboard from '@/pages/dashboard/Dashboard';
import ProDashboard from '@/pages/dashboard/ProDashboard';
import LenderWorkspace from '@/pages/lender/LenderWorkspace';
import MarketInsights from '@/pages/MarketInsights';
import CasesList from '@/pages/cases/CasesList';
import CaseDetail from '@/pages/cases/CaseDetail';
import ListingsPage from '@/pages/Listings';
import ListingDetail from '@/pages/ListingDetail';
import NewListing from '@/pages/listings/NewListing';
import ManageListing from '@/pages/listings/ManageListing';
import MakeOffer from '@/pages/listings/MakeOffer';
import QualifyBuyer from '@/pages/listings/QualifyBuyer';
import SignOffer from '@/pages/offers/SignOffer';
import VerifyIdentity from '@/pages/buyer/VerifyIdentity';
import VerifyFunds from '@/pages/buyer/VerifyFunds';
import ComplianceChecklist from '@/pages/listings/Compliance';
import FavoritesPage from '@/pages/Favorites';
import ViewingsPage from '@/pages/Viewings';
import MyOffersPage from '@/pages/MyOffers';
import ProfilePage from '@/pages/Profile';
import AdminCases from '@/pages/admin/AdminCases';
import HowItWorks from '@/pages/info/HowItWorks';
import Pricing from '@/pages/info/Pricing';
import BondCalculator from '@/pages/info/BondCalculator';
import BuyerGuide from '@/pages/info/BuyerGuide';
import ComplianceGuide from '@/pages/info/ComplianceGuide';
import Faq from '@/pages/info/Faq';
import Contact from '@/pages/info/Contact';
import Terms from '@/pages/info/Terms';
import Privacy from '@/pages/info/Privacy';

const queryClient = new QueryClient();

function Router() {
  return (
    <AppLayout>
      <Switch>
        <Route path="/" component={HomePage} />
        <Route path="/login" component={LoginPage} />
        <Route path="/register" component={RegisterPage} />

        {/* Unified mode-aware dashboard */}
        <Route path="/dashboard" component={Dashboard} />
        {/* Legacy routes redirect to unified dashboard */}
        <Route path="/seller-dashboard">{() => <Redirect to="/dashboard" />}</Route>
        <Route path="/buyer-dashboard">{() => <Redirect to="/dashboard" />}</Route>
        {/* Professional dashboard */}
        <Route path="/pro-dashboard" component={ProDashboard} />
        {/* Bank (lender) workspace — access controlled server-side via lender_users */}
        <Route path="/lender" component={LenderWorkspace} />
        <Route path="/market-insights" component={MarketInsights} />

        <Route path="/cases" component={CasesList} />
        <Route path="/cases/:id" component={CaseDetail} />
        <Route path="/listings" component={ListingsPage} />
        {/* Specific listing sub-routes before the catch-all :id route */}
        <Route path="/listings/new" component={NewListing} />
        <Route path="/listings/:id/manage" component={ManageListing} />
        <Route path="/listings/:id/compliance" component={ComplianceChecklist} />
        <Route path="/listings/:id/offer" component={MakeOffer} />
        <Route path="/listings/:id/qualify" component={QualifyBuyer} />
        <Route path="/listings/:id" component={ListingDetail} />
        {/* Offer signing */}
        <Route path="/offers/:id/sign" component={SignOffer} />
        <Route path="/verify-identity" component={VerifyIdentity} />
        <Route path="/verify-funds" component={VerifyFunds} />
        <Route path="/favorites" component={FavoritesPage} />
        <Route path="/viewings" component={ViewingsPage} />
        <Route path="/offers" component={MyOffersPage} />
        <Route path="/profile" component={ProfilePage} />
        <Route path="/admin/cases" component={AdminCases} />

        {/* Public info pages (footer links) */}
        <Route path="/how-it-works" component={HowItWorks} />
        <Route path="/pricing" component={Pricing} />
        <Route path="/bond-calculator" component={BondCalculator} />
        <Route path="/buyer-guide" component={BuyerGuide} />
        <Route path="/compliance" component={ComplianceGuide} />
        <Route path="/faq" component={Faq} />
        <Route path="/contact" component={Contact} />
        <Route path="/terms" component={Terms} />
        <Route path="/privacy" component={Privacy} />

        {/* Fallback */}
        <Route component={NotFound} />
      </Switch>
    </AppLayout>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <ModeProvider>
          <TooltipProvider>
            <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
              <Router />
            </WouterRouter>
            <Toaster />
          </TooltipProvider>
        </ModeProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default App;
