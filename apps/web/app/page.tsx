import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getApiHealth } from "@/lib/api";

// The health check must run on every request, not at build time.
export const dynamic = "force-dynamic";

export default async function HomePage() {
  const health = await getApiHealth();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Alter</h1>
        <p className="text-muted-foreground text-sm">Your trading agent, under your charter.</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>API status</CardTitle>
          <CardDescription>Checked each time this page loads.</CardDescription>
        </CardHeader>
        <CardContent className="flex items-center gap-3 text-sm">
          {health.healthy ? (
            <>
              <Badge data-testid="api-status">Healthy</Badge>
              <span className="text-muted-foreground">Database: {health.db}</span>
            </>
          ) : (
            <>
              <Badge variant="destructive" data-testid="api-status">
                Unhealthy
              </Badge>
              <span className="text-muted-foreground">{health.reason}</span>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
