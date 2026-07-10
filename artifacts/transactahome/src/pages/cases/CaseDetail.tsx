import { useEffect } from "react";
import { Link, useLocation } from "wouter";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

export default function CaseDetail() {
  const { user, isAuthenticated } = useAuth();
  const [location, setLocation] = useLocation();

  useEffect(() => {
    if (!isAuthenticated) {
      setLocation('/login');
    }
  }, [isAuthenticated, setLocation]);

  return (
    <div className="container py-8 max-w-5xl space-y-8">
      <div className="flex items-center gap-2 mb-2">
        <Button variant="ghost" size="sm" asChild className="px-2">
          <Link href="/cases">← Back to Cases</Link>
        </Button>
      </div>

      <div className="flex flex-col md:flex-row justify-between items-start md:items-end gap-4">
        <div>
          <div className="flex items-center gap-2 mb-2">
            <span className="px-2.5 py-1 bg-primary/10 text-primary rounded text-xs font-semibold uppercase tracking-wider">
              OTP Signing
            </span>
          </div>
          <h1 className="text-3xl font-display font-bold text-foreground">Case: 42 Ocean View Drive</h1>
          <p className="text-muted-foreground mt-1">Offer accepted. Pending final signatures.</p>
        </div>
      </div>

      {/* Simplified mock case view */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="md:col-span-2 space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Case Timeline</CardTitle>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="relative pl-6 border-l-2 border-primary/20 space-y-8">
                <div className="relative">
                  <div className="absolute -left-[33px] bg-primary h-4 w-4 rounded-full border-4 border-background"></div>
                  <h4 className="font-bold">OTP Generated</h4>
                  <p className="text-sm text-muted-foreground">Today at 10:45 AM</p>
                </div>
                <div className="relative">
                  <div className="absolute -left-[33px] bg-muted-foreground h-4 w-4 rounded-full border-4 border-background"></div>
                  <h4 className="font-bold">Offer Accepted</h4>
                  <p className="text-sm text-muted-foreground">Yesterday at 4:30 PM</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
        
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Parties</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="text-sm">
                  <p className="font-semibold">Seller</p>
                  <p className="text-muted-foreground">You</p>
                </div>
              </div>
              <div className="flex items-center justify-between">
                <div className="text-sm">
                  <p className="font-semibold">Buyer</p>
                  <p className="text-muted-foreground">Jane Doe</p>
                </div>
                <span className="text-xs bg-secondary/20 text-secondary-foreground px-2 py-1 rounded">Verified</span>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
