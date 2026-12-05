namespace Forge.Domain.Exceptions;

public sealed class DomainException : Exception
{
    public string ProblemType { get; }
    public int StatusCode { get; }

    public DomainException(string problemType, string message, int statusCode = 422)
        : base(message)
    {
        ProblemType = problemType;
        StatusCode = statusCode;
    }
}
