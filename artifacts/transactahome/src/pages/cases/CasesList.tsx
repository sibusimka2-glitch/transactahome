import { useEffect } from "react";
import { Link, useLocation } from "wouter";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

export default function CasesList() {
  const { user, isAuthenticated, isLoading: isAuthLoading } = useAuth();
  const [location, setLocation] = useLocation();

  useEffect(() => {
    if (!isAuthLoading && !isAuthenticated) {
      setLocation('/login');
    }
  }, [isAuthenticated, isAuthLoading, setLocation]);

  if (isAuthLoading) return null;

  return (
    <div className="container py-8 space-y-6">
      <div>
        <h1 className="text-3xl font-display font-bold text-foreground">My Cases</h1>
        <p className="text-muted-foreground mt-1">Track the progress of your property transactions.</p>
      </div>

      <Card>
        <CardContent className="p-12 text-center">
          <h2 className="text-xl font-bold mb-2">Coming Soon</h2>
          <p className="text-muted-foreground mb-6">
            The complete case management system is being deployed. Check your dashboard for active transactions.
          </p>
          <Button asChild>
            <Link href={user?.role === 'seller' ? '/dashboard' : '/buyer-dashboard'}>
              Return to Dashboard
            </Link>
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
