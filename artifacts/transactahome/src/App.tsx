import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';
import { Route, Switch, Router as WouterRouter } from 'wouter';
import { AuthProvider } from '@/hooks/use-auth';
import { AppLayout } from '@/components/layout/AppLayout';

// Pages
import HomePage from '@/pages/Home';
import LoginPage from '@/pages/Login';
import RegisterPage from '@/pages/Register';
import SellerDashboard from '@/pages/dashboard/SellerDashboard';
import BuyerDashboard from '@/pages/dashboard/BuyerDashboard';
import ProDashboard from '@/pages/dashboard/ProDashboard';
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
import ComplianceChecklist from '@/pages/listings/Compliance';

const queryClient = new QueryClient();

function Router() {
  return (
    <AppLayout>
      <Switch>
        <Route path="/" component={HomePage} />
        <Route path="/login" component={LoginPage} />
        <Route path="/register" component={RegisterPage} />
        <Route path="/dashboard" component={SellerDashboard} />
        <Route path="/buyer-dashboard" component={BuyerDashboard} />
        <Route path="/pro-dashboard" component={ProDashboard} />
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
        <TooltipProvider>
          <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
            <Router />
          </WouterRouter>
          <Toaster />
        </TooltipProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default App;
