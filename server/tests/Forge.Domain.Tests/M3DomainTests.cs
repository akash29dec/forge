using Forge.Domain.Exceptions;
using Forge.Domain.StateMachines;
using Xunit;

namespace Forge.Domain.Tests;

public sealed class M3DomainTests
{
    [Fact]
    public void LeadStateMachine_EnforcesValidAndForbiddenTransitions_AC090()
    {
        Assert.Throws<DomainException>(() => LeadStateMachine.ValidateTransitionOrThrow("new", "won"));
        LeadStateMachine.ValidateTransitionOrThrow("new", "contacted");
        LeadStateMachine.ValidateTransitionOrThrow("contacted", "trial_booked");
        LeadStateMachine.ValidateTransitionOrThrow("trial_booked", "won");
        LeadStateMachine.ValidateTransitionOrThrow("contacted", "lost");
        LeadStateMachine.ValidateTransitionOrThrow("lost", "contacted");
    }
}
