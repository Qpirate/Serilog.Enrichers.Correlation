using Microsoft.AspNetCore.Http;
using Serilog.Core;
using Serilog.Events;

namespace Serilog.Enrichers
{
	/// <summary>
	/// Sets <c>CorrelationId</c> from a caller-supplied header (e.g. <c>x-correlation-id</c>) when it is
	/// present and well-formed, otherwise from the request's W3C trace-id. The chosen value is echoed
	/// on the response header while the response has not started.
	/// </summary>
	public class CorrelationIdHeaderEnricher : ILogEventEnricher
	{
		private readonly string _headerKey;
		private readonly IHttpContextAccessor _contextAccessor;

		public CorrelationIdHeaderEnricher(string headerKey) : this(headerKey, new HttpContextAccessor())
		{
		}

		public CorrelationIdHeaderEnricher(string headerKey, IHttpContextAccessor contextAccessor)
		{
			_headerKey = headerKey;
			_contextAccessor = contextAccessor;
		}

		public void Enrich(LogEvent logEvent, ILogEventPropertyFactory propertyFactory)
		{
			HttpContext httpContext = _contextAccessor.HttpContext;
			if (httpContext == null)
				return;

			string traceId = W3CTraceContext.GetTraceId(logEvent);
			string spanId = W3CTraceContext.GetSpanId(logEvent);

			W3CTraceContext.AddTraceProperties(logEvent, traceId, spanId);

			string correlationId = GetSuppliedCorrelationId(httpContext)
				?? traceId
				?? httpContext.TraceIdentifier;

			EchoToResponse(httpContext.Response, correlationId);

			W3CTraceContext.AddCorrelationId(logEvent, correlationId);
		}

		/// <summary>
		/// Inbound request header first, then a value already echoed on the response. Both are
		/// untrusted input, so anything failing <see cref="CorrelationIdValidator"/> is discarded.
		/// </summary>
		private string GetSuppliedCorrelationId(HttpContext httpContext)
		{
			string requestValue = httpContext.Request.Headers[_headerKey].ToString();
			if (CorrelationIdValidator.IsValid(requestValue))
				return requestValue;

			string responseValue = httpContext.Response.Headers[_headerKey].ToString();
			return CorrelationIdValidator.IsValid(responseValue) ? responseValue : null;
		}

		private void EchoToResponse(HttpResponse response, string correlationId)
		{
			if (response.HasStarted || response.Headers.IsReadOnly || response.Headers.ContainsKey(_headerKey))
				return;

			response.Headers[_headerKey] = correlationId;
		}
	}
}
