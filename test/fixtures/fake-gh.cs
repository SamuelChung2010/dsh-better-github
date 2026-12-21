// Windows cannot spawn a Node shebang or a cmd shim with shell:false.
// This small .NET Framework launcher forwards all three standard streams and
// forwards argv as base64 strings, avoiding a second command-line parser.
using System;
using System.Diagnostics;
using System.IO;
using System.Text;

class FakeGh {
    static int Main(string[] args) {
        string dir = AppDomain.CurrentDomain.BaseDirectory;
        var start = new ProcessStartInfo {
            FileName = File.ReadAllText(Path.Combine(dir, "node-path")),
            Arguments = "\"" + Path.Combine(dir, "fake-gh.mjs") + "\"",
            WorkingDirectory = dir,
            UseShellExecute = false,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            CreateNoWindow = true
        };
        start.EnvironmentVariables["DSH_TEST_GH_ARGS"] = String.Join(".", Array.ConvertAll(args,
            arg => Convert.ToBase64String(Encoding.UTF8.GetBytes(arg))));
        using (var child = Process.Start(start)) {
            var stdout = child.StandardOutput.BaseStream.CopyToAsync(Console.OpenStandardOutput());
            var stderr = child.StandardError.BaseStream.CopyToAsync(Console.OpenStandardError());
            if (Array.IndexOf(args, "--input") >= 0) {
                Console.OpenStandardInput().CopyTo(child.StandardInput.BaseStream);
            }
            child.StandardInput.Close();
            child.WaitForExit();
            stdout.Wait();
            stderr.Wait();
            return child.ExitCode;
        }
    }
}
