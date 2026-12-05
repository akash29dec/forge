using Forge.Domain.Exceptions;

namespace Forge.Domain.StateMachines;

public static class LeadStateMachine
{
    private static readonly Dictionary<string, HashSet<string>> AllowedTransitions = new(StringComparer.Ordinal)
    {
        ["new"] = ["contacted", "lost"],
        ["contacted"] = ["trial_booked", "won", "lost"],
        ["trial_booked"] = ["won", "lost"],
        ["won"] = [],
        ["lost"] = ["contacted"],
    };

    public static bool IsValidStage(string stage) => AllowedTransitions.ContainsKey(stage);

    public static void ValidateTransitionOrThrow(string currentStage, string nextStage)
    {
        if (!IsValidStage(nextStage))
        {
            throw new DomainException("https://forge.invalid/problems/validation-error", $"Unknown lead stage '{nextStage}'.", 422);
        }

        if (currentStage == nextStage)
        {
            return;
        }

        if (!AllowedTransitions.TryGetValue(currentStage, out var allowed) || !allowed.Contains(nextStage))
        {
            throw new DomainException(
                "https://forge.invalid/problems/invalid-stage-transition",
                $"Lead stage transition '{currentStage}' -> '{nextStage}' is not permitted.",
                409);
        }
    }
}
