namespace Serilog.Enrichers
{
	/// <summary>
	/// Guards against header/log injection: an inbound correlation id is echoed into the response and
	/// written to every log line, so only a bounded set of token characters is accepted.
	/// Accepts W3C trace-ids, GUIDs (no braces), ULIDs and similar tokens.
	/// </summary>
	internal static class CorrelationIdValidator
	{
		/// <summary>Generous enough for a full W3C traceparent (55 chars) or a namespaced id.</summary>
		internal const int MaxLength = 128;

		internal static bool IsValid(string value)
		{
			if (string.IsNullOrEmpty(value) || value.Length > MaxLength)
				return false;

			foreach (char c in value)
			{
				bool allowed = c is (>= 'a' and <= 'z') or (>= 'A' and <= 'Z') or (>= '0' and <= '9')
					or '-' or '_' or '.' or ':';
				if (!allowed)
					return false;
			}

			return true;
		}
	}
}
