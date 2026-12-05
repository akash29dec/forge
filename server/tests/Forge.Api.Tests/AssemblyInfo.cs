using Xunit;

// Run PostgreSQL Testcontainer suites sequentially so A10.1 benchmark measurements do not contend across parallel VMs.
[assembly: CollectionBehavior(DisableTestParallelization = true)]
