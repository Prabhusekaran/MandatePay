#!/usr/bin/perl
# Reads the XES log on stdin, one record per </event>, writes one tab-separated line per event.
use strict; use warnings;
$/ = "</event>";
my %t = ();
sub attr { my ($s,$k) = @_; return ($s =~ /key="\Q$k\E" value="([^"]*)"/) ? $1 : ""; }
print join("\t", qw(case vendor vendor_name company item_category item_type doc_type spend_area gr_based goods_receipt activity user amount timestamp)), "\n";
while (my $rec = <STDIN>) {
  my $ei = rindex($rec, "<event>");
  next if $ei < 0;
  my $ti = rindex($rec, "<trace>");
  if ($ti >= 0 && $ti < $ei) {
    my $tr = substr($rec, $ti, $ei - $ti);
    %t = (
      case => attr($tr,"concept:name"), vendor => attr($tr,"Vendor"), vname => attr($tr,"Name"),
      company => attr($tr,"Company"), icat => attr($tr,"Item Category"), itype => attr($tr,"Item Type"),
      dtype => attr($tr,"Document Type"), spend => attr($tr,"Spend area text"),
      grb => attr($tr,"GR-Based Inv. Verif."), gr => attr($tr,"Goods Receipt"),
    );
  }
  my $ev = substr($rec, $ei);
  print join("\t", $t{case}, $t{vendor}, $t{vname}, $t{company}, $t{icat}, $t{itype}, $t{dtype}, $t{spend}, $t{grb}, $t{gr},
     attr($ev,"concept:name"), attr($ev,"User"), attr($ev,"Cumulative net worth (EUR)"), attr($ev,"time:timestamp")), "\n";
}
