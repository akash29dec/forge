namespace Forge.Domain.Primitives;

/// <summary>
/// Represents a monetary amount stored strictly as integer minor units (e.g., paise for INR)
/// paired with an ISO 4217 currency code (Part 1 section A8.3).
/// </summary>
public readonly record struct MoneyMinor
{
    public long AmountMinor { get; }
    public string Currency { get; }

    public MoneyMinor(long amountMinor, string currency)
    {
        if (string.IsNullOrWhiteSpace(currency) || currency.Trim().Length != 3)
        {
            throw new ArgumentException("Currency must be a 3-letter ISO 4217 code.", nameof(currency));
        }

        AmountMinor = amountMinor;
        Currency = currency.Trim().ToUpperInvariant();
    }

    public MoneyMinor Add(MoneyMinor other)
    {
        EnsureSameCurrency(other);
        return new MoneyMinor(checked(AmountMinor + other.AmountMinor), Currency);
    }

    public MoneyMinor Subtract(MoneyMinor other)
    {
        EnsureSameCurrency(other);
        return new MoneyMinor(checked(AmountMinor - other.AmountMinor), Currency);
    }

    private void EnsureSameCurrency(MoneyMinor other)
    {
        if (!string.Equals(Currency, other.Currency, StringComparison.Ordinal))
        {
            throw new InvalidOperationException(
                $"Cannot combine amounts with mismatched currencies '{Currency}' and '{other.Currency}'.");
        }
    }
}
