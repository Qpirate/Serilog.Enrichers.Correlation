using Microsoft.Extensions.DependencyInjection;
using Serilog.Configuration;
using Serilog.Core;
using Serilog.Enrichers;
using System;

namespace Serilog
{
	public static class CorrelationIdLoggerConfigurationExtensions
	{

		public static IServiceCollection WithCorrelationId(this IServiceCollection services)
		{
			services.AddSingleton<ILogEventEnricher, CorrelationIdEnricher>();
			return services;
		}

		public static IServiceCollection WithCorrelationIdHeader(this IServiceCollection services, string headerKey = "x-correlation-id")
		{
			services.AddSingleton<ILogEventEnricher>(sp => new CorrelationIdHeaderEnricher(headerKey));
			return services;
		}

		public static LoggerConfiguration WithCorrelationId(this LoggerEnrichmentConfiguration enrichmentConfiguration)
		{
			return enrichmentConfiguration == null
				? throw new ArgumentNullException(nameof(enrichmentConfiguration))
				: enrichmentConfiguration.With<CorrelationIdEnricher>();
		}

		[Obsolete("headerKey was never read by CorrelationIdEnricher. Use WithCorrelationIdHeader(headerKey) to take the id from a header, or WithCorrelationId() for the W3C trace-id.")]
		public static LoggerConfiguration WithCorrelationId(this LoggerEnrichmentConfiguration enrichmentConfiguration, string headerKey)
		{
			return enrichmentConfiguration.WithCorrelationId();
		}

		public static LoggerConfiguration WithCorrelationIdHeader(
			this LoggerEnrichmentConfiguration enrichmentConfiguration,
			string headerKey = "x-correlation-id")
		{
			return enrichmentConfiguration == null
				? throw new ArgumentNullException(nameof(enrichmentConfiguration))
				: enrichmentConfiguration.With(new CorrelationIdHeaderEnricher(headerKey));
		}
	}
}
