using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Stripe;

namespace Microsoft.AspNetCore.Builder;

public static class PaymentsController
{
    public static WebApplication UsePaymentsController(this WebApplication app)
    {
        app.MapPost("/create-payment-intent",
            [Authorize(Roles = "Customer")] async (PaymentIntentRequest req) =>
            {
                StripeConfiguration.ApiKey = "sk_test_51TdX7c2QYuaJbvVgSnmdv6wQrGwq97zHEcN7Ewym1OQSC3oM0tM4Kyz1HbwpjLM7FDXy3TQb5RWJOoQDPgOi9Y0400zZtADG1C";

                var options = new PaymentIntentCreateOptions
                {
                    Amount = (long)(req.Amount * 100),
                    Currency = "eur",
                    PaymentMethodTypes = new List<string> { "card", "paypal" },
                };

                var service = new PaymentIntentService();
                var intent = await service.CreateAsync(options);

                return Results.Ok(new { clientSecret = intent.ClientSecret });
            })
            .WithName("CreatePaymentIntent")
            .Produces<object>(StatusCodes.Status200OK);

        return app;
    }
}

public record PaymentIntentRequest(double Amount);